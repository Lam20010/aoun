"""The clinic side of the 2.0 loop, inside the doctor portal.

- Visits at the doctor's facility, with attendance reported by the clinic. A missed visit is what makes the
  follow-up agent invite the person to choose again; a completed visit closes the referral.
- The nurse-callback queue for the facility's district (requests from the app or the call when a person is worried).
- Referral priority for the doctor's own patients, which orders the eligibility agent's outreach.

Staff see an alias, never a name or ID. Opening the health record still requires the person's own booking with the doctor.
"""
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from .. import catalog
from ..doctor import _alias, _log, current_doctor
from ..security import mask_phone
from .common import clock, trace
from .followup import clinic_outcome

router = APIRouter(prefix="/doctor/api/clinic")
EARLY_MINUTES = 15  # attendance can be reported from 15 minutes before the visit


class OutcomeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outcome: Literal["completed", "missed"]


class CallbackIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outcome: Literal["reached", "no_answer"]


def _visit(c, booking_id, doc):
    row = c.execute("""SELECT b.id,b.status,b.case_id,s.start_local,s.facility_id,s.doctor_id,r.id AS rid
                       FROM bookings b JOIN slots s ON s.id=b.slot_id JOIN cases sc ON sc.id=b.case_id
                       JOIN residents r ON r.id=sc.resident_id WHERE b.id=?""", (booking_id,)).fetchone()
    if row is None or row["facility_id"] != doc["facility"]:
        raise HTTPException(404, "visit_not_found")
    return row


@router.get("/visits")
def visits(request: Request, doc=Depends(current_doctor)):
    """Visits at this facility from two days ago to a week ahead, on the 2.0 clock."""
    state = request.app.state
    now = clock(state.settings)
    with state.db.tx() as c:
        rows = c.execute("""SELECT b.id AS booking_id,b.status,b.sehhaty_ref,b.case_id,s.start_local,s.kind,s.center,s.doctor_id,
                                   sc.screening,r.*,rr.priority,
                                   (SELECT kind FROM support_requests q WHERE q.booking_id=b.id AND q.status IN ('confirmed','fulfilled')) AS ride
                            FROM bookings b JOIN slots s ON s.id=b.slot_id JOIN cases sc ON sc.id=b.case_id
                            JOIN residents r ON r.id=sc.resident_id LEFT JOIN referral_review rr ON rr.case_id=sc.id
                            WHERE s.facility_id=? AND b.status IN ('confirmed','attended','missed')
                            AND s.start_local>=? AND s.start_local<? ORDER BY s.start_local,b.id LIMIT 300""",
                         (doc["facility"], (now - timedelta(days=2)).isoformat(), (now + timedelta(days=7)).isoformat())).fetchall()
    out = []
    for r in rows:
        screening = catalog.SCREENINGS.get(r["screening"], {})
        doctor = catalog.doctor(r["doctor_id"]) if r["doctor_id"] else None
        out.append({"booking_id": r["booking_id"], "case_id": r["case_id"], "patient": r["id"], "alias": _alias(r),
                    "start": r["start_local"], "kind": r["kind"], "center": r["center"], "status": r["status"],
                    "screening_ar": screening.get("ar", r["screening"]), "screening_en": screening.get("en", r["screening"]),
                    "ride": r["ride"], "language": r["language"], "mine": r["doctor_id"] == doc["id"],
                    "doctor_ar": doctor["name_ar"] if doctor else "", "doctor_en": doctor["name_en"] if doctor else "",
                    "priority": r["priority"] or "routine",
                    "reportable": r["status"] == "confirmed" and r["start_local"] <= (now + timedelta(minutes=EARLY_MINUTES)).isoformat()})
    return {"now": now.isoformat(), "facility": catalog.facility(doc["facility"]), "visits": out}


@router.post("/visits/{booking_id}/outcome")
def report(booking_id: str, body: OutcomeIn, request: Request, doc=Depends(current_doctor)):
    """The clinic reports attendance. The follow-up agent takes it from here."""
    state = request.app.state
    now = clock(state.settings)
    with state.db.tx() as c:
        visit = _visit(c, booking_id, doc)
        if visit["status"] == "confirmed" and visit["start_local"] > (now + timedelta(minutes=EARLY_MINUTES)).isoformat():
            raise HTTPException(409, "visit_not_started")
        result = clinic_outcome(c, f"portal-{booking_id}-{body.outcome}", booking_id, body.outcome, now)
        _log(c, visit["rid"], doc["id"], "reported_" + body.outcome)
    if not result["replayed"]:
        state.orchestrator.tick()  # deliver the rebooking invitation now rather than at the next cycle
    return {"outcome": body.outcome, "replayed": result["replayed"]}


@router.get("/callbacks")
def callbacks(request: Request, doc=Depends(current_doctor)):
    """People in this facility's district who asked a nurse to call them."""
    state = request.app.state
    district = catalog.facility(doc["facility"])["district"]
    with state.db.tx() as c:
        rows = c.execute("""SELECT t.id AS task_id,t.topic,t.run_at,r.id,r.gender,r.language,r.phone_enc,sc.screening
                            FROM tasks t JOIN cases sc ON sc.id=t.case_id
                            JOIN residents r ON r.id=sc.resident_id
                            WHERE t.type='nurse_callback' AND t.state='pending' AND r.district=?
                            ORDER BY t.run_at,t.id LIMIT 100""", (district,)).fetchall()
    out = []
    for r in rows:
        try:
            phone = mask_phone(state.vault.decrypt(r["phone_enc"]))
        except Exception:
            phone = "•••"
        screening = catalog.SCREENINGS.get(r["screening"], {})
        out.append({"id": r["task_id"], "alias": _alias(r), "requested_at": r["run_at"], "topic": r["topic"],
                    "language": r["language"], "phone": phone,
                    "screening_ar": screening.get("ar", r["screening"]), "screening_en": screening.get("en", r["screening"])})
    return {"district_ar": catalog.DISTRICTS[district][0], "district_en": catalog.DISTRICTS[district][1], "callbacks": out}


@router.post("/callbacks/{task_id}")
def close_callback(task_id: str, body: CallbackIn, request: Request, doc=Depends(current_doctor)):
    state = request.app.state
    now = clock(state.settings)
    district = catalog.facility(doc["facility"])["district"]
    with state.db.tx() as c:
        task = c.execute("""SELECT t.*,r.district FROM tasks t JOIN cases sc ON sc.id=t.case_id JOIN residents r ON r.id=sc.resident_id
                            WHERE t.id=? AND t.type='nurse_callback'""", (task_id,)).fetchone()
        if task is None or task["district"] != district:
            raise HTTPException(404, "callback_not_found")
        if task["state"] != "pending":
            return {"status": task["state"]}
        if body.outcome == "reached":
            c.execute("UPDATE tasks SET state='done' WHERE id=?", (task_id,))
        else:
            # Try again in two hours; the request stays in the queue.
            c.execute("UPDATE tasks SET run_at=? WHERE id=?", ((now + timedelta(hours=2)).isoformat(), task_id))
        trace(c, "follow_up", "nurse_callback", task["case_id"], body.outcome, now)
    return {"status": "done" if body.outcome == "reached" else "pending"}
