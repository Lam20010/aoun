import json
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from .. import catalog, ministry, patient
from ..security import _same, hash_token, require_admin_key, secrets_token
from . import campaigns, followup, individual
from .common import case_context, clock, eligibility

router = APIRouter(prefix="/v2")
Barrier = Literal["far", "work_hours", "transport", "fear", "no_need", "other", "none"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Preferences(Strict):
    barrier: Barrier
    evening: bool = False
    ride: bool = False
    step_free: bool = False
    remember: StrictBool = False


class Confirmation(Strict):
    offer_id: str = Field(min_length=4, max_length=80)
    accepted: StrictBool


class Constraints(Strict):
    budget_sar: int = Field(campaigns.DEFAULT_LIMITS["budget_sar"], ge=0, le=1000000)
    staff_shifts: int = Field(campaigns.DEFAULT_LIMITS["staff_shifts"], ge=0, le=1000)
    days: int = Field(campaigns.DEFAULT_LIMITS["days"], ge=1, le=7)
    max_travel_minutes: int = Field(campaigns.DEFAULT_LIMITS["max_travel_minutes"], ge=1, le=180)


class Approval(Strict):
    kind: Literal["mobile_clinic", "extended_hours", "community_center", "workplace", "university", "residential_compound", "transport_program"]


class Outcome(Strict):
    event_id: str = Field(min_length=4, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")
    booking_id: str = Field(min_length=4, max_length=80)
    outcome: Literal["completed", "missed"]


@router.post("/demo/1042", dependencies=[Depends(require_admin_key)])
def demo_session(request: Request):
    state = request.app.state
    if not state.settings.demo_mode:
        raise HTTPException(404)
    token = secrets_token()
    with state.db.tx() as c:
        c.execute("INSERT INTO patient_tokens VALUES (?,?,?)",
                  (hash_token(token), "R1042", clock(state.settings).isoformat()))
    return {"token": token, "case_id": "C1042", "synthetic": True}


@router.post("/operations/cases/{case_id}/review", dependencies=[Depends(require_admin_key)])
def review(case_id: str, request: Request):
    state = request.app.state
    with state.db.tx() as c:
        return individual.identify(c, case_id, clock(state.settings))


def my_case(c, resident):
    row = c.execute("""SELECT id FROM cases WHERE resident_id=?
                       ORDER BY CASE WHEN status='open' THEN 0 WHEN status='booked' THEN 1 ELSE 2 END,due_date,id LIMIT 1""",
                    (resident["id"],)).fetchone()
    if not row:
        raise HTTPException(404, "no_referral")
    return case_context(c, row["id"])


@router.post("/patient/options")
def patient_options(request: Request, body: Preferences | None = None, resident=Depends(patient.current_patient)):
    state = request.app.state
    with state.db.tx() as c:
        case = my_case(c, resident)
        if body is None:
            saved = c.execute("SELECT * FROM behavior_memory WHERE case_id=?", (case["id"],)).fetchone()
            body = Preferences(barrier=saved["barrier"], evening=bool(saved["evening"]), ride=bool(saved["ride"]),
                               step_free=bool(saved["step_free"])) if saved else Preferences(barrier="none")
        return individual.recommend(c, case, body, clock(state.settings))


@router.delete("/patient/memory")
def forget(request: Request, resident=Depends(patient.current_patient)):
    with request.app.state.db.tx() as c:
        c.execute(
            "DELETE FROM behavior_memory WHERE case_id IN (SELECT id FROM cases WHERE resident_id=?)", (resident["id"],))
        c.execute("DELETE FROM turn_context WHERE resident_id=?", (resident["id"],))
        c.execute("UPDATE care_permissions SET allow_learning=0 WHERE resident_id=?", (resident["id"],))
        c.execute("DELETE FROM prior_bookings_at_consent WHERE resident_id=?", (resident["id"],))
    return {"forgotten": True}


@router.post("/patient/confirm")
def confirm(body: Confirmation, request: Request, resident=Depends(patient.current_patient)):
    state = request.app.state
    with state.db.tx() as c:
        return individual.confirm(c, my_case(c, resident), body.offer_id, body.accepted, clock(state.settings))


CAMPAIGN_KIND = {"mobile_clinic": ("عيادة متنقلة في حيّك", "A mobile clinic in your district"),
                 "extended_hours": ("مواعيد مسائية إضافية في مركزك", "Extra evening hours at your center"),
                 "community_center": ("فحص في مركز الحي", "Screening at the community center"),
                 "workplace": ("فحص في مقر العمل", "Screening at the workplace"),
                 "university": ("فحص في الجامعة", "Screening at the university"),
                 "residential_compound": ("فحص في المجمع السكني", "Screening at your compound"),
                 "transport_program": ("توصيل مجاني لموعد الفحص", "A free ride to your screening")}


def _visit(c, booking_id):
    row = c.execute("""SELECT b.id,b.status,s.start_local,s.center,s.kind,
                              (SELECT q.kind FROM support_requests q WHERE q.booking_id=b.id
                               AND q.status IN ('confirmed','fulfilled')) AS ride
                       FROM bookings b JOIN slots s ON s.id=b.slot_id WHERE b.id=?""", (booking_id,)).fetchone() if booking_id else None
    return {"start": row["start_local"], "center": row["center"], "kind": row["kind"], "status": row["status"],
            "ride": row["ride"]} if row else None


@router.get("/patient/inbox")
def inbox(request: Request, resident=Depends(patient.current_patient)):
    """What the follow-up agent delivered to this person, with what each message is about."""
    with request.app.state.db.tx() as c:
        rows = c.execute("""SELECT o.id,o.kind,o.delivered_at,o.booking_id,o.campaign_id FROM outreach o
                            JOIN cases sc ON sc.id=o.case_id WHERE sc.resident_id=? AND o.status='delivered'
                            ORDER BY o.delivered_at DESC,o.id""", (resident["id"],)).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            item["visit"] = _visit(c, row["booking_id"])
            if row["campaign_id"]:
                camp = c.execute("SELECT status,decision FROM campaigns WHERE id=?", (row["campaign_id"],)).fetchone()
                selected = json.loads(camp["decision"]).get("selected") or {}
                ar, en = CAMPAIGN_KIND.get(selected.get("kind"), ("حملة فحص في حيّك", "A screening campaign in your district"))
                item["campaign"] = {"kind": selected.get("kind"), "title_ar": ar, "title_en": en,
                                    "days": selected.get("days"), "window": selected.get("window"),
                                    "active": camp["status"] == "active"}
            out.append(item)
    return {"messages": out}


@router.get("/patient/memory")
def memory(request: Request, resident=Depends(patient.current_patient)):
    """The preferences the behavioral agent keeps, if the person allowed it."""
    with request.app.state.db.tx() as c:
        row = c.execute("""SELECT m.barrier,m.evening,m.ride,m.step_free,m.consent_at FROM behavior_memory m
                           JOIN cases sc ON sc.id=m.case_id WHERE sc.resident_id=?
                           ORDER BY m.consent_at DESC LIMIT 1""", (resident["id"],)).fetchone()
    if not row:
        return {"saved": False}
    return {"saved": True, "barrier": row["barrier"], "evening": bool(row["evening"]), "ride": bool(row["ride"]),
            "step_free": bool(row["step_free"]), "since": row["consent_at"]}


@router.get("/patient/journey")
def journey(request: Request, resident=Depends(patient.current_patient)):
    """Where this person's referral stands, from invitation to a clinic-verified visit."""
    state = request.app.state
    now = clock(state.settings)
    with state.db.tx() as c:
        try:
            case = my_case(c, resident)
        except HTTPException:
            return {"case_id": None, "stage": "no_referral"}
        bookings = c.execute("""SELECT b.id FROM bookings b WHERE b.case_id=? ORDER BY b.confirmed_at DESC,b.id DESC""",
                             (case["id"],)).fetchall()
        visits = [_visit(c, b["id"]) for b in bookings]
        current = next((v for v in visits if v["status"] == "confirmed"), None)
        last = visits[0] if visits else None
        pending = c.execute("""SELECT COUNT(*) AS n FROM outreach WHERE case_id=? AND status='delivered'
                               AND kind IN ('screening_invitation','campaign_invitation','rebooking_invitation')""",
                            (case["id"],)).fetchone()["n"]
        callback = c.execute("""SELECT run_at FROM tasks WHERE case_id=? AND type='nurse_callback' AND state='pending'
                                ORDER BY run_at LIMIT 1""", (case["id"],)).fetchone()
    status = case["status"]
    stage = ("completed" if status == "completed" else "closed" if status == "closed"
             else "booked" if current else "missed" if last and last["status"] == "missed"
             else "invited" if pending else "due" if eligibility(case, now) == "eligible" else "not_due")
    return {"case_id": case["id"], "stage": stage, "current": current, "last": last,
            "visits": {"missed": sum(v["status"] == "missed" for v in visits),
                       "attended": sum(v["status"] == "attended" for v in visits)},
            "invitations": pending, "callback_at": callback["run_at"] if callback else None, "now": now.isoformat()}


def clinic_auth(request: Request, x_clinic_key: str = Header(default="")):
    if not _same(x_clinic_key, request.app.state.settings.clinic_key):
        raise HTTPException(401, "unauthorized")


@router.post("/clinic/events", dependencies=[Depends(clinic_auth)])
def clinic_event(body: Outcome, request: Request):
    state = request.app.state
    with state.db.tx() as c:
        return followup.clinic_outcome(c, body.event_id, body.booking_id, body.outcome, clock(state.settings))


@router.get("/ministry/districts", dependencies=[Depends(ministry.current_staff)])
def districts(request: Request):
    state = request.app.state
    with state.db.tx() as c:
        return {"districts": [campaigns.district_state(c, d, clock(state.settings)) for d in catalog.DISTRICTS]}


@router.post("/ministry/districts/{district}/proposals", dependencies=[Depends(ministry.current_staff)])
def propose(district: str, body: Constraints, request: Request):
    if district not in catalog.DISTRICTS:
        raise HTTPException(404, "district_not_found")
    state = request.app.state
    with state.db.tx() as c:
        return campaigns.propose(c, district, body.model_dump(), clock(state.settings))


@router.get("/ministry/campaigns", dependencies=[Depends(ministry.current_staff)])
def campaign_list(request: Request):
    rows = request.app.state.db.all("""SELECT id,district,status,decision FROM campaigns
                                      WHERE status IN ('proposed','active') ORDER BY created_at DESC,id""")
    return {"campaigns": [{"id": row["id"], "district": row["district"], "status": row["status"],
                          **json.loads(row["decision"])} for row in rows]}


@router.post("/ministry/campaigns/{campaign_id}/approval")
def approve(campaign_id: str, body: Approval, request: Request, staff=Depends(ministry.current_staff)):
    state = request.app.state
    with state.db.tx() as c:
        return campaigns.approve(c, campaign_id, body.kind, staff, clock(state.settings))


@router.get("/ministry/campaigns/{campaign_id}", dependencies=[Depends(ministry.current_staff)])
def monitor(campaign_id: str, request: Request):
    state = request.app.state
    with state.db.tx() as c:
        result = campaigns.monitor(c, campaign_id, clock(state.settings))
        review = c.execute("SELECT next_proposal FROM campaign_reviews WHERE campaign_id=?",
                           (campaign_id,)).fetchone()
        result["follow_up_proposal"] = review["next_proposal"] if review else None
        return result


@router.post("/operations/tick", dependencies=[Depends(require_admin_key)])
def tick(request: Request):
    return request.app.state.orchestrator.tick()


@router.get("/operations/trace/{entity_id}", dependencies=[Depends(require_admin_key)])
def audit(entity_id: str, request: Request):
    return {"decisions": [dict(row) for row in request.app.state.db.all(
        "SELECT agent,action,reason,at FROM agent_trace WHERE entity_id=? ORDER BY at,action", entity_id)]}
