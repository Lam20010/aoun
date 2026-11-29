"""Patient-authorized free-text turns, staff handover, and campaign impact endpoints."""
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from .. import catalog
from ..doctor import _log, _my_patient, current_doctor
from ..ministry import current_staff
from ..patient import current_patient
from ..security import require_tool_key
from ..tools import _session
from . import demo_dialogue, dialogue, impact, individual, personalization, followup
from .api import Preferences, clinic_auth
from .common import clock, eligibility, trace

router = APIRouter()


class PreferencesAccess(BaseModel):
    model_config = ConfigDict(extra="forbid")
    allow_history: StrictBool
    allow_learning: StrictBool
    allow_model: StrictBool


class VoiceTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conversation_id: str = Field(min_length=6, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")
    utterance: str = Field(min_length=1, max_length=1200)


class ClinicPriority(BaseModel):
    model_config = ConfigDict(extra="forbid")
    priority: Literal["routine", "expedited"]


def _case(c, case_id, resident_id):
    row = c.execute("""SELECT sc.*,r.district,r.contact_permission FROM cases sc
                       JOIN residents r ON r.id=sc.resident_id WHERE sc.id=? AND sc.resident_id=?""",
                    (case_id, resident_id)).fetchone()
    if row is None:
        raise HTTPException(404, "referral_not_found")
    return row


def _permissions(c, rid):
    return c.execute("SELECT * FROM care_permissions WHERE resident_id=?", (rid,)).fetchone()


@router.put("/v2/patient/intelligence-permissions")
def set_permissions(body: PreferencesAccess, request: Request, patient=Depends(current_patient)):
    rid = patient["id"]
    with request.app.state.db.tx() as c:
        previous = _permissions(c, rid)
        c.execute("""INSERT INTO care_permissions (resident_id,allow_history,allow_learning,allow_model,updated_at)
                     VALUES (?,?,?,?,?) ON CONFLICT(resident_id) DO UPDATE SET
                     allow_history=excluded.allow_history,allow_learning=excluded.allow_learning,
                     allow_model=excluded.allow_model,updated_at=excluded.updated_at""",
                  (rid, int(body.allow_history), int(body.allow_learning), int(body.allow_model),
                   clock(request.app.state.settings).isoformat()))
        personalization.change_learning_permission(c, rid, bool(
            previous and previous["allow_learning"]), body.allow_learning)
        if not body.allow_model:
            c.execute("DELETE FROM turn_context WHERE resident_id=?", (rid,))
    return body


@router.get("/v2/patient/intelligence-permissions")
def read_permissions(request: Request, patient=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        row = _permissions(c, patient["id"])
        return {key: bool(row and row[key]) for key in PreferencesAccess.model_fields}


@router.get("/v2/patient/referrals/{case_id}/priority")
def priority(case_id: str, request: Request, patient=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        case = _case(c, case_id, patient["id"])
        return personalization.outreach_profile(c, case, clock(request.app.state.settings))


@router.put("/v2/doctor/residents/{rid}/referrals/{case_id}/priority")
def clinician_review(rid: str, case_id: str, body: ClinicPriority, request: Request, doctor=Depends(current_doctor)):
    with request.app.state.db.tx() as c:
        _my_patient(request, doctor, rid)
        _case(c, case_id, rid)
        c.execute("""INSERT INTO referral_review VALUES (?,?) ON CONFLICT(case_id)
                     DO UPDATE SET priority=excluded.priority""", (case_id, body.priority))
        _log(c, rid, doctor["id"], "set_referral_priority")
    return body


def _process(request, case_id, rid, utterance, *, call_id=None, remember=False):
    if not utterance.strip():
        raise HTTPException(422, "empty_utterance")
    db = request.app.state.db

    def authorized(c):
        case = _case(c, case_id, rid)
        permission = _permissions(c, rid)
        if not permission or not permission["allow_model"]:
            raise HTTPException(403, "resident_model_permission_required")
        if call_id is not None:
            live = c.execute("SELECT status FROM call_sessions WHERE id=? AND case_id=?",
                             (call_id, case_id)).fetchone()
            if not case["contact_permission"] or not live or live["status"] != "active":
                raise HTTPException(403, "call_not_active")
        return case

    entity = call_id or case_id
    with db.tx() as c:
        authorized(c)
        previous = c.execute("""SELECT decision FROM turn_context WHERE entity_id=? AND resident_id=? AND expires_at>?""",
                             (entity, rid, clock(request.app.state.settings).isoformat())).fetchone()
    context = dialogue.TurnDecision.model_validate_json(previous["decision"]) if previous else None
    source = "anthropic"
    if request.app.state.settings.demo_mode and not dialogue.configured():
        source = "offline_demo"
        decision = demo_dialogue.interpret(utterance, context)
    else:
        try:
            decision = dialogue.interpret(utterance, previous_decision=context)
        except dialogue.ModelUnavailable as exc:
            raise HTTPException(503, detail=str(exc)) from exc
    with db.tx() as c:
        case = authorized(c)
        now = clock(request.app.state.settings)
        c.execute("""INSERT INTO turn_context VALUES (?,?,?,?) ON CONFLICT(entity_id) DO UPDATE SET
                     decision=excluded.decision, expires_at=excluded.expires_at""",
                  (entity, rid, decision.model_dump_json(), (now+timedelta(minutes=15)).isoformat()))
        trace(c, "behavioral", "interpret_turn", entity, decision.tool, now)
        result = {"reasoning_source": source, "case_status": case["status"], "action": decision.tool, "barrier": decision.barrier, "options": [],
                  "requested": {"evening": decision.evening, "step_free": decision.step_free, "ride": decision.ride}}
        if decision.tool == "search_slots":
            if eligibility(case, now) != "eligible":
                result["next_action"] = "review_current_plan"
                return result
            preferences = Preferences(barrier=decision.barrier, evening=decision.evening, ride=decision.ride,
                                      step_free=decision.step_free, remember=remember)
            result.update(individual.recommend(c, case, preferences, now, call_id=call_id, infer_evening=False))
            if call_id:
                for option in result["options"]:
                    option["choice"] = option["offer_id"]
        elif decision.tool == "explain_screening":
            screening = catalog.SCREENINGS[case["screening"]]
            result["screening"] = {key: screening[key] for key in ("ar", "en")}
        return result


@router.post("/v2/patient/referrals/{case_id}/turn")
def patient_turn(case_id: str, body: dialogue.ResidentTurn, request: Request, patient=Depends(current_patient)):
    if not body.allow_model_processing:
        raise HTTPException(403, "turn_permission_required")
    return _process(request, case_id, patient["id"], body.utterance, remember=body.remember_preferences)


@router.post("/tools/coordinate_turn", dependencies=[Depends(require_tool_key)])
def voice_turn(body: VoiceTurn, request: Request):
    session = _session(request, body.conversation_id)
    case = request.app.state.db.one("SELECT resident_id FROM cases WHERE id=?", session["case_id"])
    if not case:
        raise HTTPException(403, "call_not_active")
    return _process(request, session["case_id"], case["resident_id"], body.utterance, call_id=session["id"])


class CallbackChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool


@router.post("/v2/patient/referrals/{case_id}/decline")
def decline_referral(case_id: str, body: CallbackChoice, request: Request, patient=Depends(current_patient)):
    if not body.confirmed:
        raise HTTPException(422, "confirmation_required")
    with request.app.state.db.tx() as c:
        case = _case(c, case_id, patient["id"])
        if case["status"] == "closed":
            return {"status": "closed"}
        if case["status"] != "open":
            raise HTTPException(409, "referral_not_open")
        c.execute("UPDATE cases SET status='closed' WHERE id=?", (case_id,))
        c.execute("UPDATE outreach SET status='cancelled' WHERE case_id=? AND status='pending'", (case_id,))
        for hold in c.execute("SELECT id,slot_id FROM holds WHERE case_id=? AND status='held'", (case_id,)).fetchall():
            c.execute("UPDATE holds SET status='released' WHERE id=?", (hold["id"],))
            c.execute("UPDATE slots SET remaining=remaining+1 WHERE id=?", (hold["slot_id"],))
        trace(c, "follow_up", "close_referral", case_id, "patient_declined", clock(request.app.state.settings))
    return {"status": "closed"}


@router.post("/v2/patient/referrals/{case_id}/callback")
def request_callback(case_id: str, body: CallbackChoice, request: Request, patient=Depends(current_patient)):
    if not body.confirmed:
        raise HTTPException(422, "confirmation_required")
    with request.app.state.db.tx() as c:
        case = _case(c, case_id, patient["id"])
        if case["status"] in ("completed", "closed"):
            raise HTTPException(409, "referral_closed")
        task_id, _ = followup.callback(c, case_id, "screening_question", clock(request.app.state.settings))
    return {"status": "pending", "task_id": task_id}


@router.get("/v2/clinic/handovers", dependencies=[Depends(clinic_auth)])
def handovers(request: Request):
    return {"pending": [dict(r) for r in request.app.state.db.all("""SELECT id,case_id,topic,run_at FROM tasks
                WHERE type='nurse_callback' AND state='pending' ORDER BY run_at,id LIMIT 100""")]}


@router.post("/v2/clinic/handovers/{task_id}/resolve", dependencies=[Depends(clinic_auth)])
def resolve(task_id: str, request: Request):
    with request.app.state.db.tx() as c:
        task = c.execute("SELECT state FROM tasks WHERE id=? AND type='nurse_callback'", (task_id,)).fetchone()
        if not task:
            raise HTTPException(404, "callback_not_found")
        if task["state"] == "cancelled":
            raise HTTPException(409, "callback_cancelled")
        c.execute("UPDATE tasks SET state='done' WHERE id=? AND state='pending'", (task_id,))
    return {"status": "done"}


@router.get("/v2/ministry/campaigns/{cid}/impact")
def campaign_impact(cid: str, request: Request, staff=Depends(current_staff)):
    with request.app.state.db.tx() as c:
        if not c.execute("SELECT 1 FROM campaigns WHERE id=?", (cid,)).fetchone():
            raise HTTPException(404, "campaign_not_found")
        return impact.report(c, cid, clock(request.app.state.settings))
