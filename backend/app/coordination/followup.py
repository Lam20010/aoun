"""Verify clinic outcomes and deliver due work into the synthetic patient inbox atomically."""
from fastapi import HTTPException
from ..security import new_id
from .common import case_context, eligibility, enqueue, trace


def callback(c, case_id, topic, at):
    existing = c.execute("""SELECT id FROM tasks WHERE case_id=? AND type='nurse_callback' AND state='pending'
                            ORDER BY run_at,id LIMIT 1""", (case_id,)).fetchone()
    if existing:
        return existing["id"], False
    task_id = new_id("tk")
    c.execute("INSERT INTO tasks (id,case_id,type,topic,run_at,state) VALUES (?,?,'nurse_callback',?,?,'pending')",
              (task_id,case_id,topic,at.isoformat()))
    return task_id, True


def clinic_outcome(c, event_id, bid, outcome, now):
    receipt = c.execute("SELECT * FROM clinic_receipts WHERE event_id=?", (event_id,)).fetchone()
    if receipt:
        if (receipt["booking_id"], receipt["outcome"]) != (bid, outcome):
            raise HTTPException(409, "event_id_conflict")
        return {"outcome": outcome, "replayed": True}
    booking = c.execute("SELECT * FROM bookings WHERE id=?", (bid,)).fetchone()
    if not booking:
        raise HTTPException(404, "booking_not_found")
    target = "attended" if outcome == "completed" else "missed"
    if booking["status"] not in ("confirmed", target):
        raise HTTPException(409, "booking_already_closed")
    c.execute("INSERT INTO clinic_receipts VALUES (?,?,?,?)", (event_id, bid, outcome, now.isoformat()))
    if booking["status"] == target:
        return {"outcome": outcome, "replayed": True}
    cid = booking["case_id"]
    c.execute("UPDATE bookings SET status=? WHERE id=?", (target, bid))
    c.execute("UPDATE outreach SET status='cancelled' WHERE case_id=? AND status='pending'", (cid,))
    c.execute("UPDATE support_requests SET status=? WHERE booking_id=? AND status='confirmed'",
              ("fulfilled" if outcome == "completed" else "cancelled", bid))
    if outcome == "completed":
        c.execute("UPDATE cases SET status='completed',due=0 WHERE id=?", (cid,))
    else:
        c.execute("UPDATE cases SET status='open' WHERE id=?", (cid,))
        if case_context(c, cid)["contact_permission"]:
            enqueue(c, "rebook-"+bid, cid, "rebooking_invitation", now, booking=bid)
    trace(c, "follow_up", "clinic_outcome", cid, outcome, now)
    return {"outcome": outcome, "replayed": False}


def deliver(c, now, limit=100):
    jobs = c.execute("""SELECT * FROM outreach WHERE status='pending' AND run_at<=?
                        ORDER BY CASE kind WHEN 'rebooking_invitation' THEN 0 WHEN 'appointment_reminder' THEN 1
                                           WHEN 'screening_invitation' THEN 2 ELSE 3 END,run_at,id LIMIT ?""", (now.isoformat(), limit)).fetchall()
    delivered = cancelled = 0
    for job in jobs:
        case = case_context(c, job["case_id"])
        allowed = bool(case["contact_permission"])
        if job["kind"] == "appointment_reminder":
            booking = c.execute("""SELECT b.status,s.start_local FROM bookings b JOIN slots s ON s.id=b.slot_id
                                   WHERE b.id=?""", (job["booking_id"],)).fetchone()
            allowed = allowed and booking["status"] == "confirmed" and booking["start_local"] > now.isoformat(
            )
        else:
            allowed = allowed and eligibility(case, now) == "eligible"
            if job["campaign_id"]:
                campaign = c.execute("SELECT status FROM campaigns WHERE id=?",
                                     (job["campaign_id"],)).fetchone()
                allowed = allowed and campaign["status"] == "active"
        if allowed:
            # This persisted inbox is the demo delivery adapter. The API does not call a telephone provider.
            c.execute("UPDATE outreach SET status='delivered',delivered_at=? WHERE id=?",
                      (now.isoformat(), job["id"]))
            from .device import enqueue as enqueue_call_alert
            enqueue_call_alert(c, job)
            delivered += 1
        else:
            c.execute("UPDATE outreach SET status='cancelled' WHERE id=?", (job["id"],))
            cancelled += 1
        trace(c, "follow_up", "dispatch", job["case_id"], job["kind"]
              if allowed else "eligibility_or_consent_changed", now)
    return {"delivered": delivered, "cancelled": cancelled}
