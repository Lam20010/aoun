"""Eligibility, Behavioral and Resource decisions for an individual referral."""
from datetime import datetime, timedelta

from fastapi import HTTPException
from .. import link, sehhaty
from ..security import new_id
from .common import case_context, eligibility, enqueue, trace


def identify(c, case_id, now):
    case = case_context(c, case_id)
    reason = eligibility(case, now)
    if reason == "eligible" and not case["contact_permission"]:
        reason = "contact_declined"
    if reason == "eligible":
        enqueue(c, "initial-" + case_id, case_id, "screening_invitation", now)
    trace(c, "eligibility", "review_referral", case_id, reason, now)
    return {"case_id": case_id, "decision": reason}


def ranked_slots(c, case, now, evening=False, ride=False, step_free=False):
    # Search actual remaining capacity. The travel estimate is synthetic district-level information.
    rows = c.execute("""SELECT s.*, p.travel_minutes, p.campaign_id FROM program_slots p JOIN slots s ON s.id=p.slot_id
                        WHERE s.district=? AND s.screening IN (?, 'general') AND s.start_local>?
                        AND s.remaining>0 ORDER BY s.start_local,s.id""",
                     (case["district"], case["screening"], now.isoformat())).fetchall()
    prior = c.execute("""SELECT b.status,s.kind,s.id AS slot_id,s.start_local FROM bookings b JOIN slots s ON s.id=b.slot_id
                         WHERE b.case_id=? AND b.status IN ('missed','attended') ORDER BY b.confirmed_at DESC LIMIT 1""",
                      (case["id"],)).fetchone()
    options = []
    for row in rows:
        hour = datetime.fromisoformat(row["start_local"]).hour
        if evening and hour < 16 or ride and not row["transport"] or step_free and not row["step_free"]:
            continue
        if prior and prior["status"] == "missed" and prior["slot_id"] == row["id"]:
            continue
        # Among suitable choices, learn from the last missed time band and prefer a nearby resource.
        repeat = int(bool(prior and prior["status"] == "missed" and
                          (datetime.fromisoformat(prior["start_local"]).hour >= 16) == (hour >= 16)))
        options.append(((repeat, row["travel_minutes"], row["start_local"], row["id"]), row))
    return [row for _, row in sorted(options, key=lambda item: item[0])]


def recommend(c, case, preference, now):
    if eligibility(case, now) != "eligible":
        raise HTTPException(409, "screening_not_open")
    cid = case["id"]
    if preference.remember:
        c.execute("""INSERT INTO behavior_memory VALUES (?,?,?,?,?,?)
                     ON CONFLICT(case_id) DO UPDATE SET barrier=excluded.barrier, evening=excluded.evening,
                     ride=excluded.ride,step_free=excluded.step_free,consent_at=excluded.consent_at""",
                  (cid, preference.barrier, int(preference.evening), int(preference.ride),
                   int(preference.step_free), now.isoformat()))
    trace(c, "behavioral", "assess_barrier", cid,
          "resident_preferences" if preference.remember else "this_visit_only", now)
    support = {"fear": "offer_nurse_callback", "no_need": "offer_screening_information",
               "transport": "offer_ride", "far": "nearest_available", "work_hours": "offer_evening"}.get(preference.barrier, "review_preferences")
    result = []
    slots = ranked_slots(c, case, now, preference.evening or preference.barrier == "work_hours",
                         preference.ride, preference.step_free)
    for row in slots[:3]:
        oid = new_id("offer")
        expiry = min(now + timedelta(minutes=15), datetime.fromisoformat(row["start_local"]))
        c.execute("INSERT INTO care_offers VALUES (?,?,?,?,?,NULL)",
                  (oid, cid, row["id"], int(preference.ride), expiry.isoformat()))
        result.append({"offer_id": oid, "center": row["center"], "slot_id": row["id"], "start": row["start_local"],
                       "travel_minutes": row["travel_minutes"], "ride": preference.ride, "step_free": bool(row["step_free"])})
    trace(c, "resource", "search_slots", cid, "matched_capacity" if result else "no_matching_capacity", now)
    return {"options": result, "next_action": support if result else "discuss_other_preferences"}


def confirm(c, case, oid, accepted, now):
    if not accepted:
        raise HTTPException(409, "patient_confirmation_required")
    offer = c.execute("SELECT * FROM care_offers WHERE id=? AND case_id=?", (oid, case["id"])).fetchone()
    if not offer:
        raise HTTPException(404, "offer_not_found")
    if offer["booking_id"]:
        return dict(c.execute("SELECT id,status,sehhaty_ref FROM bookings WHERE id=?", (offer["booking_id"],)).fetchone())
    if eligibility(case, now) != "eligible" or offer["expires_at"] <= now.isoformat():
        raise HTTPException(409, "request_new_offer")
    sid = offer["slot_id"]
    if c.execute("UPDATE slots SET remaining=remaining-1 WHERE id=? AND remaining>0", (sid,)).rowcount != 1:
        raise HTTPException(409, "slot_taken")
    bid = new_id("bk")
    slot = c.execute("SELECT * FROM slots WHERE id=?", (sid,)).fetchone()
    ref = sehhaty.client().book(case, slot)
    c.execute("INSERT INTO bookings VALUES (?,?,?,?,'confirmed',?,?)",
              (bid, case["id"], sid, oid, now.isoformat(), ref))
    c.execute("UPDATE cases SET status='booked' WHERE id=?", (case["id"],))
    c.execute("UPDATE care_offers SET booking_id=? WHERE id=?", (bid, oid))
    for hold in c.execute("SELECT * FROM holds WHERE case_id=? AND status='held'", (case["id"],)).fetchall():
        c.execute("UPDATE holds SET status='released' WHERE id=?", (hold["id"],))
        c.execute("UPDATE slots SET remaining=remaining+1 WHERE id=?", (hold["slot_id"],))
    if offer["ride"]:
        c.execute("INSERT INTO support_requests VALUES (?,?,?,'confirmed')", (new_id("ride"), bid, "car"))
    booking_followup(c, case["id"], bid, slot["start_local"], now)
    trace(c, "resource", "confirm_booking", case["id"], "patient_accepted", now)
    link.record(c, case["district"], "booked")
    return {"id": bid, "sehhaty_ref": ref, "status": "confirmed"}


def booking_followup(c, case_id, booking_id, starts, now):
    c.execute("UPDATE outreach SET status='cancelled' WHERE case_id=? AND status='pending'", (case_id,))
    if case_context(c, case_id)["contact_permission"]:
        when = max(now, datetime.fromisoformat(starts) - timedelta(days=1))
        enqueue(c, "reminder-" + booking_id, case_id, "appointment_reminder", when, booking=booking_id)
