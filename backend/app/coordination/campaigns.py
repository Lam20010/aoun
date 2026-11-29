"""City intelligence diagnoses the gap. Resource decisions are reproducible and require MOH approval."""
import json
from datetime import timedelta
from fastapi import HTTPException

from . import access_campaigns, impact
from .common import enqueue, trace
from .fixtures import add_slot
from ..security import new_id

MIN_GROUP = 50
DEFAULT_LIMITS = {"budget_sar": 12000, "staff_shifts": 12, "days": 3, "max_travel_minutes": 30}
# Each candidate supplies regular or mobile screening capacity near the neighborhood.
# Cost in SAR and nurse shifts are synthetic planning assumptions per day.
STRATEGIES = {
    "mobile_clinic": (60, 3200, 3, 8, ("far", "transport", "work_hours")),
    "extended_hours": (32, 950, 2, 22, ("work_hours",)),
    "community_center": (40, 1900, 2, 12, ("far", "transport")),
}


def district_state(c, district, now):
    day = now.date().isoformat()
    rows = c.execute("""SELECT sc.status,sc.due,sc.due_date,r.contact_permission,m.barrier
                        FROM screening_program p JOIN cases sc ON sc.id=p.case_id
                        JOIN residents r ON r.id=sc.resident_id LEFT JOIN behavior_memory m ON m.case_id=sc.id
                        WHERE r.district=?""", (district,)).fetchall()
    if len(rows) < MIN_GROUP:
        return {"district": district, "suppressed": True}
    overdue = reachable = 0
    barriers = {}
    for row in rows:
        if row["status"] == "open" and row["due"] and row["due_date"] <= day:
            overdue += 1
            if row["contact_permission"]:
                reachable += 1
                if row["barrier"]:
                    reason = row["barrier"]
                    barriers[reason] = barriers.get(reason, 0)+1
    seats = c.execute("""SELECT COALESCE(SUM(s.remaining),0) AS n FROM program_slots p
                         JOIN slots s ON s.id=p.slot_id WHERE s.district=? AND s.start_local>?""",
                      (district, now.isoformat())).fetchone()["n"]
    return {"district": district, "suppressed": False, "cohort": len(rows), "overdue": overdue,
            "contactable": reachable, "available_slots": seats, "gap": max(0, overdue-seats),
            "completed": sum(r["status"] == "completed" for r in rows),
            "booked": sum(r["status"] == "booked" for r in rows),
            "barriers": {k: v for k, v in barriers.items() if v >= MIN_GROUP}}


def options(c, state, limits, now):
    inventory = c.execute("SELECT * FROM campaign_inventory WHERE id=1").fetchone()
    if inventory is None:
        return []
    budget = min(limits["budget_sar"], inventory["budget_sar"])
    shifts = min(limits["staff_shifts"], inventory["staff_shifts"])
    items = []
    for strategy, (per_day, cost, staff, travel, reasons) in STRATEGIES.items():
        days = min(limits["days"], budget//cost, shifts//staff)
        if strategy == "mobile_clinic":
            days = min(days, inventory["mobile_days"])
        seats = min(days*per_day, state["gap"], state["contactable"])
        if seats <= 0 or travel > limits["max_travel_minutes"]:
            continue
        days = (seats+per_day-1)//per_day
        matching = sum(state["barriers"].get(reason, 0) for reason in reasons)
        # Rank incremental seats likely to be taken using explicit demo assumptions, then by cost.
        fit = matching / max(1, state["contactable"])
        forecast = round(seats*(0.5+0.4*fit))
        items.append({"kind": strategy, "days": days, "seats": seats, "cost_sar": cost*days, "staff_shifts": staff*days,
                      "travel_minutes": travel, "window": "16:00–22:00", "estimated_bookings": forecast})
    items.extend(access_campaigns.alternatives(c, state, limits, budget, shifts, now))
    return sorted(items, key=lambda item: (-item["estimated_bookings"], item["cost_sar"], item["kind"]))


def propose(c, district, limits, now):
    state = district_state(c, district, now)
    if state["suppressed"]:
        raise HTTPException(409, "insufficient_cohort")
    choices = options(c, state, limits, now)
    if not choices:
        raise HTTPException(409, "no_feasible_intervention")
    existing = c.execute("SELECT * FROM campaigns WHERE district=? AND status='proposed'",
                         (district,)).fetchone()
    decision = {"inputs": state, "constraints": limits, "alternatives": choices}
    if existing and json.loads(existing["decision"]) == decision:
        return {"id": existing["id"], "status": "proposed", **decision}
    if existing:
        c.execute("UPDATE campaigns SET status='closed' WHERE id=?", (existing["id"],))
    cid = new_id("camp")
    c.execute("INSERT INTO campaigns (id,district,status,decision,created_at) VALUES (?,?,'proposed',?,?)",
              (cid, district, json.dumps(decision), now.isoformat()))
    trace(c, "city_intelligence", "diagnose_gap", cid, "overdue_exceeds_capacity", now)
    trace(c, "resource", "rank_campaigns", cid, choices[0]["kind"], now)
    return {"id": cid, "status": "proposed", **decision}


def add_clinic_capacity(c, cid, district, selected, now):
    slots, days, kind = selected["seats"], selected["days"], selected["kind"]
    for i in range(days*6):
        count = slots//(days*6) + int(i < slots % (days*6))
        if count:
            at = (now+timedelta(days=1+i//6)).replace(hour=16+i % 6, minute=0, second=0, microsecond=0)
            add_slot(c, f"{cid}-{i}", district, at, count, selected["travel_minutes"],
                     "mobile_clinic" if kind == "mobile_clinic" else "center", cid)
            if kind == "community_center":
                c.execute("UPDATE slots SET center=? WHERE id=?", ("مركز الحي المجتمعي", f"{cid}-{i}"))


def approve(c, cid, kind, staff, now):
    row = c.execute("SELECT * FROM campaigns WHERE id=?", (cid,)).fetchone()
    if not row:
        raise HTTPException(404, "campaign_not_found")
    decision = json.loads(row["decision"])
    if row["status"] == "active" and decision["selected"]["kind"] == kind:
        return monitor(c, cid, now)
    if row["status"] != "proposed":
        raise HTTPException(409, "campaign_not_pending")
    selected = next((item for item in decision["alternatives"] if item["kind"] == kind), None)
    state = district_state(c, row["district"], now)
    if not selected or state["suppressed"] or selected not in options(c, state, decision["constraints"], now):
        raise HTTPException(409, "refresh_proposal")
    days = selected["days"]
    mobile = days if kind == "mobile_clinic" else 0
    cost, shifts = selected["cost_sar"], selected["staff_shifts"]
    reserved = c.execute("""UPDATE campaign_inventory SET budget_sar=budget_sar-?,staff_shifts=staff_shifts-?,mobile_days=mobile_days-?
                            WHERE id=1 AND budget_sar>=? AND staff_shifts>=? AND mobile_days>=?""",
                         (cost, shifts, mobile, cost, shifts, mobile)).rowcount
    if reserved != 1:
        raise HTTPException(409, "resources_changed")
    decision["selected"] = selected
    c.execute("UPDATE campaigns SET status='active',approved_by=?,approved_at=?,decision=? WHERE id=?",
              (staff, now.isoformat(), json.dumps(decision), cid))
    slots = selected["seats"]
    impact.freeze(c, cid, row["district"], now, days)
    if kind in STRATEGIES:
        add_clinic_capacity(c, cid, row["district"], selected, now)
    else:
        access_campaigns.allocate(c, selected, row["district"], cid, now)
    # One invitation per resident per active campaign cycle. The patient still chooses a slot.
    candidates = c.execute("""SELECT sc.id FROM screening_program p JOIN cases sc ON sc.id=p.case_id
                              JOIN residents r ON r.id=sc.resident_id LEFT JOIN behavior_memory m ON m.case_id=sc.id
                              WHERE r.district=? AND r.contact_permission=1 AND (?<>'transport_program' OR m.barrier='transport')
                              AND sc.due=1 AND sc.status='open' AND sc.due_date<=? AND NOT EXISTS
                              (SELECT 1 FROM outreach o JOIN campaigns ca ON ca.id=o.campaign_id
                               WHERE o.case_id=sc.id AND ca.status='active' AND o.status!='cancelled')
                              ORDER BY sc.due_date,sc.id LIMIT ?""", (row["district"], kind, now.date().isoformat(), slots)).fetchall()
    for case in candidates:
        c.execute("""UPDATE outreach SET status='cancelled' WHERE case_id=? AND status='pending'
                     AND kind='screening_invitation'""", (case["id"],))
        enqueue(c, cid+"-"+case["id"], case["id"], "campaign_invitation", now, campaign=cid)
    trace(c, "orchestrator", "execute_approved_campaign", cid, kind, now)
    return monitor(c, cid, now)


def monitor(c, cid, now):
    campaign = c.execute("SELECT * FROM campaigns WHERE id=?", (cid,)).fetchone()
    if not campaign:
        raise HTTPException(404, "campaign_not_found")
    decision = json.loads(campaign["decision"])
    metrics = {k: 0 for k in ("confirmed", "attended", "missed", "cancelled")}
    for row in c.execute("""SELECT b.status,COUNT(*) AS n FROM bookings b
                            WHERE EXISTS (SELECT 1 FROM program_slots p WHERE p.slot_id=b.slot_id AND p.campaign_id=?)
                               OR EXISTS (SELECT 1 FROM ride_usage u WHERE u.booking_id=b.id AND u.campaign_id=?)
                            OR EXISTS (SELECT 1 FROM cancelled_campaign_rides x WHERE x.booking_id=b.id AND x.campaign_id=?)
                               OR EXISTS (SELECT 1 FROM recovery_campaigns rc WHERE rc.booking_id=b.id AND rc.campaign_id=?)
                            GROUP BY b.status""", (cid,cid,cid,cid)).fetchall():
        metrics[row["status"]] = row["n"]
    sends = c.execute(
        "SELECT COUNT(*) AS n FROM outreach WHERE campaign_id=? AND status='delivered'", (cid,)).fetchone()["n"]
    decided = metrics["attended"]+metrics["missed"]
    action = "review_barriers_and_replan" if decided >= 5 and metrics["missed"] / \
        decided >= 0.25 else "continue_monitoring"
    return {"id": cid, "district": campaign["district"], "status": campaign["status"], "allocated": decision.get("selected"),
            "delivered_invitations": sends, "bookings": metrics, "next_action": action, "impact": impact.report(c, cid, now)}
