import json
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from .. import catalog, ministry, patient
from ..security import _same, hash_token, require_admin_key, secrets_token
from . import campaigns, followup, individual
from .common import case_context, clock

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


@router.get("/patient/inbox")
def inbox(request: Request, resident=Depends(patient.current_patient)):
    return {"messages": [dict(r) for r in request.app.state.db.all(
        """SELECT o.id,o.kind,o.delivered_at,o.booking_id,o.campaign_id FROM outreach o JOIN cases sc ON sc.id=o.case_id
           WHERE sc.resident_id=? AND o.status='delivered' ORDER BY o.delivered_at DESC,o.id""", resident["id"])]}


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
