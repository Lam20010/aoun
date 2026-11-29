"""The Ministry's coordination room: one read model of the orchestrator and its five agents, plus demo controls.

Everything returned here is either about a campaign (not a person) or a count. Agent decisions about individual
referrals are only counted per action; counts from 1 to 4 are returned as null, like the rest of the board.
"""
import hashlib
import json
from dataclasses import replace
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .. import catalog, ministry
from . import campaigns, individual
from .access_campaigns import TITLES, TRANSPORT
from .common import case_context, clock, eligibility, trace

router = APIRouter(prefix="/v2")
SMALL = 5
INITIAL_INVENTORY = {"budget_sar": 30000, "staff_shifts": 30, "mobile_days": 6}
CAMPAIGN_TITLES = {**TITLES, "mobile_clinic": ("عيادة متنقلة", "Mobile screening clinic"),
                   "extended_hours": ("تمديد ساعات المركز", "Extended clinic hours"),
                   "community_center": ("فحص في مركز الحي", "Community-center screening")}

# The orchestrator and the five agents of the 2.0 plan, in the order a referral meets them.
AGENTS = [
    ("orchestrator", "المنسّق", "Orchestrator",
     "يشغّل دورة كل ١٠ ثوانٍ: يقرأ الإحالات المستحقة، يشخّص فجوات الأحياء، يراقب الحملات ويرسل المهام المعلّقة.",
     "Runs a cycle every 10 seconds: reads due referrals, diagnoses district gaps, monitors campaigns, delivers pending work."),
    ("eligibility", "وكيل الأهلية", "Eligibility agent",
     "يقرأ تاريخ الاستحقاق من صحتي، ولا يجدول تواصلًا إلا لحالة مفتوحة مستحقة وبإذن تواصل ساري.",
     "Reads due dates from Sehhaty and queues contact only for an open, due case with current permission."),
    ("behavioral", "الوكيل السلوكي", "Behavioral agent",
     "يفهم سبب الشخص وتفضيلاته (مساء، توصيل، مدخل بلا درج) ويحفظها فقط بإذنه، ويتعلم من نمط الحضور.",
     "Understands the person's barrier and preferences, saves them only with permission, learns from attendance."),
    ("city_intelligence", "وكيل ذكاء المدينة", "City intelligence agent",
     "يجمع الحالات حسب الحي ويكشف العجز بين المتأخرين والمواعيد، ويطلب مراجعة إذا وصل الغياب ٢٥٪.",
     "Aggregates cases by district, finds the gap between overdue people and places, asks for review at 25% misses."),
    ("resource", "وكيل الموارد", "Resource agent",
     "يقارن العيادة المتنقلة وتمديد الساعات ومراكز الأحياء والعمل والمواصلات بنفس الميزانية والكوادر.",
     "Compares mobile clinics, longer hours, community, workplace and transport options under one budget."),
    ("follow_up", "وكيل المتابعة", "Follow-up agent",
     "يرسل الدعوات والتذكيرات، ويستقبل تقارير العيادة: الحضور يغلق الحالة، والغياب يطلب اختيار موعد جديد.",
     "Sends invitations and reminders, verifies clinic reports: completion closes the case, a miss asks to rebook."),
]
ACTION_AR = {
    "review_referral": "مراجعة إحالة", "assess_barrier": "فهم السبب", "search_slots": "بحث عن مواعيد",
    "confirm_booking": "تأكيد حجز", "diagnose_gap": "تشخيص فجوة", "rank_campaigns": "ترتيب الخيارات",
    "execute_approved_campaign": "تنفيذ حملة معتمدة", "close_campaign": "إغلاق حملة", "review_outcomes": "مراجعة النتائج",
    "dispatch": "إرسال", "clinic_outcome": "تقرير العيادة", "interpret_turn": "فهم رسالة", "decline": "إغلاق بطلب الشخص",
    "callback": "طلب اتصال من ممرضة", "nurse_callback": "اتصال ممرضة", "outbound_call": "اتصال هاتفي من رفيدة/رفيد", "close_referral": "إغلاق الإحالة", "demo_simulation": "محاكاة تجريبية",
}
REASON_AR = {
    "synthetic_residents_answered": "سكان افتراضيون ردّوا على الدعوات",
    "placed": "تم الاتصال", "dry_run": "مخطط (بدون مزود اتصال)", "reached": "تم الاتصال", "no_answer": "لم يرد", "patient_declined": "بطلب الشخص",
    "eligible": "مستحق", "not_due": "غير مستحق بعد", "contact_declined": "لا إذن تواصل", "completed": "مكتمل",
    "booked": "محجوز", "resident_preferences": "تفضيلات محفوظة بإذن", "this_visit_only": "لهذه الزيارة فقط",
    "matched_capacity": "وُجدت مواعيد", "no_matching_capacity": "لا مواعيد مطابقة", "patient_accepted": "وافق الشخص",
    "overdue_exceeds_capacity": "المتأخرون أكثر من المواعيد", "window_ended": "انتهت الفترة",
    "review_barriers_and_replan": "غياب مرتفع: إعادة تخطيط", "screening_invitation": "دعوة فحص",
    "campaign_invitation": "دعوة حملة", "appointment_reminder": "تذكير موعد", "rebooking_invitation": "دعوة لإعادة الحجز",
    "eligibility_or_consent_changed": "أُلغي: تغيّر الاستحقاق أو الإذن", "missed": "غياب", "completed_visit": "حضور",
}
OUTREACH_AR = {"screening_invitation": "دعوات فحص", "campaign_invitation": "دعوات حملات",
               "appointment_reminder": "تذكيرات مواعيد", "rebooking_invitation": "دعوات إعادة حجز"}


def _cell(n):
    return n if n == 0 or n >= SMALL else None


def _title(kind):
    return CAMPAIGN_TITLES.get(kind, (kind, kind))


def _campaign(c, row, now):
    decision = json.loads(row["decision"])
    alternatives = [{**opt, "title_ar": _title(opt["kind"])[0], "title_en": _title(opt["kind"])[1],
                     "unit_ar": "رحلة" if opt["kind"] == TRANSPORT else "موعد"} for opt in decision["alternatives"]]
    out = {"id": row["id"], "district": row["district"], "district_ar": catalog.DISTRICTS[row["district"]][0],
           "status": row["status"], "created_at": row["created_at"], "approved_at": row["approved_at"],
           "inputs": decision["inputs"], "constraints": decision["constraints"], "alternatives": alternatives,
           "selected": None, "monitor": None, "review": None}
    if decision.get("selected"):
        kind = decision["selected"]["kind"]
        out["selected"] = {**decision["selected"], "title_ar": _title(kind)[0], "title_en": _title(kind)[1]}
        out["monitor"] = campaigns.monitor(c, row["id"], now)
        review = c.execute("SELECT * FROM campaign_reviews WHERE campaign_id=?", (row["id"],)).fetchone()
        if review:
            out["review"] = {"reviewed_at": review["reviewed_at"], "next_proposal": review["next_proposal"]}
    return out


def overview(state):
    """Everything the coordination tab shows, in one read."""
    now = clock(state.settings)
    with state.db.tx() as c:
        since = (now - timedelta(days=30)).isoformat()
        counts = c.execute("""SELECT agent,action,reason,COUNT(*) AS n,MAX(at) AS last FROM agent_trace
                              WHERE at>=? GROUP BY agent,action,reason""", (since,)).fetchall()
        by_agent = {}
        for row in counts:
            entry = by_agent.setdefault(row["agent"], {"total": 0, "last_at": None, "actions": []})
            entry["total"] += row["n"]
            entry["last_at"] = max(filter(None, (entry["last_at"], row["last"])), default=None)
            entry["actions"].append({"action": row["action"], "action_ar": ACTION_AR.get(row["action"], row["action"]),
                                     "reason": row["reason"], "reason_ar": REASON_AR.get(row["reason"], _title(row["reason"])[0]),
                                     "n": _cell(row["n"])})
        cycle = getattr(state.orchestrator, "last_cycle", None) or {}
        agents = []
        for key, ar, en, role_ar, role_en in AGENTS:
            entry = by_agent.get(key, {"total": 0, "last_at": None, "actions": []})
            if key == "orchestrator":
                cycles = getattr(state.orchestrator, "cycles", 0)
                entry = {**entry, "total": entry["total"] + cycles,
                         "last_at": max(filter(None, (entry["last_at"], cycle.get("at"))), default=None),
                         "actions": [{"action": "cycle", "action_ar": "دورة تنسيق", "reason": "since_start",
                                      "reason_ar": "منذ تشغيل الخادم", "n": cycles}] + entry["actions"]}
            entry["actions"].sort(key=lambda a: -(a["n"] or 0))
            agents.append({"key": key, "name_ar": ar, "name_en": en, "role_ar": role_ar, "role_en": role_en,
                           "total": entry["total"] if key == "orchestrator" else _cell(entry["total"]), "last_at": entry["last_at"], "actions": entry["actions"][:5]})
        outreach = {}
        for row in c.execute("SELECT kind,status,COUNT(*) AS n FROM outreach GROUP BY kind,status").fetchall():
            item = outreach.setdefault(row["kind"], {"kind": row["kind"], "ar": OUTREACH_AR.get(row["kind"], row["kind"]),
                                                     "pending": 0, "delivered": 0, "cancelled": 0})
            item[row["status"]] = _cell(row["n"])
        inventory = c.execute("SELECT * FROM campaign_inventory WHERE id=1").fetchone()
        districts = []
        for key, (ar, en, _lat, _lon) in catalog.DISTRICTS.items():
            st = campaigns.district_state(c, key, now)
            districts.append({**st, "ar": ar, "en": en,
                              "has_draft": bool(c.execute("SELECT 1 FROM campaigns WHERE district=? AND status='proposed'", (key,)).fetchone()),
                              "has_active": bool(c.execute("SELECT 1 FROM campaigns WHERE district=? AND status='active'", (key,)).fetchone())})
        rows = c.execute("""SELECT * FROM campaigns ORDER BY CASE status WHEN 'proposed' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
                            COALESCE(approved_at,created_at) DESC,id LIMIT 12""").fetchall()
        camps = [_campaign(c, row, now) for row in rows]
        callbacks = c.execute("SELECT COUNT(*) AS n FROM tasks WHERE type='nurse_callback' AND state='pending'").fetchone()["n"]
        log = [dict(r) for r in c.execute("""SELECT agent,action,entity_id,reason,at FROM agent_trace
                                             WHERE entity_id LIKE ? ORDER BY at DESC,id DESC LIMIT 14""", ("camp%",)).fetchall()]
        for item in log:
            camp = next((x for x in camps if x["id"] == item["entity_id"]), None)
            item["district_ar"] = camp["district_ar"] if camp else ""
            item["action_ar"] = ACTION_AR.get(item["action"], item["action"])
            item["reason_ar"] = REASON_AR.get(item["reason"], _title(item["reason"])[0])
    return {"now": now.isoformat(), "demo": state.settings.demo_mode, "interval_seconds": 10,
            "last_cycle": cycle or None, "agents": agents, "outreach": list(outreach.values()),
            "inventory": dict(inventory) if inventory else None, "initial_inventory": INITIAL_INVENTORY,
            "limits": campaigns.DEFAULT_LIMITS, "districts": districts, "campaigns": camps,
            "nurse_callbacks_pending": _cell(callbacks), "log": log, "min_group": campaigns.MIN_GROUP}


@router.get("/ministry/command", dependencies=[Depends(ministry.current_staff)])
def command(request: Request):
    return overview(request.app.state)


@router.post("/ministry/command/tick", dependencies=[Depends(ministry.current_staff)])
def run_cycle(request: Request):
    """Run the same coordination cycle the server runs every ten seconds, now."""
    request.app.state.orchestrator.tick()
    return overview(request.app.state)


# ---------- demo only: advance the clock and play a campaign through with the synthetic cohort ----------

class Simulation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    campaign_id: str = Field(min_length=4, max_length=60, pattern=r"^camp_[a-z0-9]+$")
    acceptance: float = Field(0.7, ge=0.1, le=1.0)
    miss_rate: float = Field(0.2, ge=0.0, le=0.6)
    close_window: bool = True


def _advance(state, at):
    state.settings = replace(state.settings, demo_now=at.isoformat())
    state.orchestrator.settings = state.settings


def _share(case_id, salt, rate):
    """Deterministic synthetic draw so the same campaign plays out the same way every time."""
    digest = hashlib.sha256((salt + case_id).encode()).digest()
    return digest[0] / 255 < rate


@router.post("/ministry/demo/simulate")
def simulate(body: Simulation, request: Request, staff=Depends(ministry.current_staff)):
    """Demo mode only. Fictional residents answer a live campaign's invitations through the same agents the app uses,
    the clinic reports synthetic attendance, and the clock moves past the visits so monitoring and impact fill in."""
    from .api import Preferences
    from .followup import clinic_outcome
    state = request.app.state
    if not state.settings.demo_mode:
        raise HTTPException(404)
    if not state.settings.demo_now:
        _advance(state, clock(state.settings))
    # Deliver the campaign's invitations. The follow-up agent sends at most 100 per cycle, so run until none are due.
    for _ in range(10):
        state.orchestrator.tick()
        if not state.db.one("SELECT 1 FROM outreach WHERE campaign_id=? AND status='pending' AND run_at<=?",
                            body.campaign_id, clock(state.settings).isoformat()):
            break
    now = clock(state.settings)
    with state.db.tx() as c:
        camp = c.execute("SELECT * FROM campaigns WHERE id=?", (body.campaign_id,)).fetchone()
        if not camp:
            raise HTTPException(404, "campaign_not_found")
        if camp["status"] != "active":
            raise HTTPException(409, "campaign_not_active")
        decision = json.loads(camp["decision"])
        invited = c.execute("""SELECT DISTINCT o.case_id FROM outreach o
                               WHERE o.campaign_id=? AND o.status='delivered'
                               AND NOT EXISTS (SELECT 1 FROM cases sc JOIN patient_tokens t ON t.resident_id=sc.resident_id
                                               WHERE sc.id=o.case_id)
                               ORDER BY o.case_id""", (camp["id"],)).fetchall()
        booked = []
        for row in invited:
            case = case_context(c, row["case_id"])
            if eligibility(case, now) != "eligible" or not _share(case["id"], camp["id"] + "accept", body.acceptance):
                continue
            memory = c.execute("SELECT * FROM behavior_memory WHERE case_id=?", (case["id"],)).fetchone()
            barrier = memory["barrier"] if memory else "none"
            ride = barrier == "transport"
            pref = Preferences(barrier=barrier, evening=True, ride=ride, step_free=False)
            offers = individual.recommend(c, case, pref, now, infer_evening=True)["options"]
            if not offers and ride:
                pref = Preferences(barrier=barrier, evening=True, ride=False, step_free=False)
                offers = individual.recommend(c, case, pref, now)["options"]
            ours = [o for o in offers if c.execute("SELECT 1 FROM program_slots WHERE slot_id=? AND campaign_id=?",
                                                    (o["slot_id"], camp["id"])).fetchone()]
            choices = ours or offers
            # Fictional residents spread over the times they were offered.
            pick = choices[hashlib.sha256((camp["id"] + case["id"]).encode()).digest()[1] % len(choices)] if choices else None
            if not pick:
                continue
            try:
                result = individual.confirm(c, case, pick["offer_id"], True, now)
            except HTTPException:
                continue
            booked.append((pick["start"], result["id"], case["id"]))
        trace(c, "orchestrator", "demo_simulation", camp["id"], "synthetic_residents_answered", now)
    state.orchestrator.tick()  # follow-up sends each new booking its reminder
    if not booked:
        return {"booked": 0, "attended": 0, "missed": 0, "overview": overview(state)}
    # Walk the clock through the day-before reminders, then through each visit as the clinic reports it.
    ids = [b[1] for b in booked]
    marks = ",".join("?" * len(ids))
    reminders = sorted({r["run_at"] for r in state.db.all(
        f"SELECT run_at FROM outreach WHERE status='pending' AND kind='appointment_reminder' AND booking_id IN ({marks})", *ids)})
    for at in reminders:
        if datetime.fromisoformat(at) > clock(state.settings):
            _advance(state, datetime.fromisoformat(at))
        state.orchestrator.tick()
    attended = missed = 0
    by_time = {}
    for start, bid, cid in booked:
        by_time.setdefault(start, []).append((bid, cid))
    for start in sorted(by_time, key=datetime.fromisoformat):
        _advance(state, max(clock(state.settings), datetime.fromisoformat(start) + timedelta(minutes=30)))
        now = clock(state.settings)
        with state.db.tx() as c:
            for bid, cid in by_time[start]:
                outcome = "missed" if _share(cid, camp["id"] + "miss", body.miss_rate) else "completed"
                clinic_outcome(c, "sim-" + bid, bid, outcome, now)
                attended += outcome == "completed"
                missed += outcome == "missed"
        state.orchestrator.tick()  # follow-up sends rebooking invitations; city intelligence checks the miss rate
    if body.close_window:
        with state.db.tx() as c:
            study = c.execute("SELECT end_at FROM impact_studies WHERE campaign_id=?", (camp["id"],)).fetchone()
        end = datetime.fromisoformat(study["end_at"]) if study else now
        if end > now:
            _advance(state, end + timedelta(minutes=1))
        state.orchestrator.tick()
    return {"booked": len(booked), "attended": attended, "missed": missed, "window": decision["constraints"],
            "overview": overview(state)}


@router.post("/ministry/demo/clock")
def move_clock(request: Request, hours: int = 24, staff=Depends(ministry.current_staff)):
    """Demo mode only: move the rehearsal clock forward and run one cycle."""
    state = request.app.state
    if not state.settings.demo_mode:
        raise HTTPException(404)
    if not 1 <= hours <= 24 * 14:
        raise HTTPException(422, "hours_out_of_range")
    _advance(state, clock(state.settings) + timedelta(hours=hours))
    state.orchestrator.tick()
    return overview(state)
