from datetime import datetime, timezone, timedelta
from fastapi import HTTPException

from ..security import new_id

RIYADH = timezone(timedelta(hours=3))


def clock(settings):
    if settings.demo_mode and settings.demo_now:
        return datetime.fromisoformat(settings.demo_now).astimezone(RIYADH)
    return datetime.now(RIYADH)


def trace(c, agent, action, entity, reason, now):
    c.execute("INSERT INTO agent_trace VALUES (?,?,?,?,?,?)",
              (new_id("tr"), agent, action, entity, reason, now.isoformat()))


def case_context(c, case_id):
    row = c.execute("""SELECT c.*, r.district, r.contact_permission FROM cases c
                       JOIN residents r ON r.id=c.resident_id WHERE c.id=?""", (case_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "case_not_found")
    return row


def eligibility(case, now):
    if case["status"] != "open":
        return case["status"]
    if not case["due"] or case["due_date"] > now.date().isoformat():
        return "not_due"
    return "eligible"


def enqueue(c, key, case_id, kind, when, booking=None, campaign=None):
    c.execute("""INSERT INTO outreach (id,case_id,kind,run_at,status,booking_id,campaign_id)
                 VALUES (?,?,?,?,'pending',?,?) ON CONFLICT(id) DO NOTHING""",
              (key, case_id, kind, when.isoformat(), booking, campaign))
