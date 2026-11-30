"""Tools the voice agents (Rafeed and Rufaida) call, in the order the conversation uses them:

  1. get_appointment         read the appointment already held for this person
  2. confirm_booking         confirm the held appointment, or a chosen alternative
  3. record_barrier          if they say no: save the ONE main reason (fixed code)
  4. send_location_link      with consent, text a one-time link to share location
  5. get_solutions           options that remove their reason (evening, mobile clinic, ride, ...)
  6. request_transport       a car (alone / with family / wheelchair) or the metro, with a pickup time
  7. set_preferences         wheelchair-ready center, home test, companion reminders, female doctor
  8. confirm_booking         after reading the plan back and hearing a clear yes
  9. request_nurse_callback  for medical questions or wanting a person
 10. opt_out                 never call again

Design rules:
- Every request needs the shared tool key (X-Aoun-Key) AND a conversation bound to a call the server started.
- The conversation id is filled in by ElevenLabs itself (system__conversation_id), never by the language model.
- Inputs are fixed choices wherever possible, so nothing a caller says is stored as text.
- Responses carry only what the agent needs to say: no names, IDs, phone numbers or conditions.
"""
import math
from datetime import datetime, timedelta, timezone
from enum import Enum

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import catalog, link, sehhaty
from .db import DISTRICT_AR
from .security import hash_token, new_id, require_tool_key, secrets_token

RIYADH = timezone(timedelta(hours=3))
MAX_TOOL_CALLS_PER_CALL = 40
MAX_OPTIONS = 3
LOCATION_LINK_MINUTES = 30
DEMO_CLAIM_MINUTES = 15

router = APIRouter(prefix="/tools", dependencies=[Depends(require_tool_key)])

AR_DAYS = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]
AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو",
             "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]


# ---------- request models (strict: unknown fields are rejected) ----------

class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conversation_id: str = Field(min_length=6, max_length=100, pattern=r"^[A-Za-z0-9_\-]+$")


class Empty(Strict):
    pass


class Reason(str, Enum):
    transport = "transport"              # "ما عندي مشوار": no one to take them
    far = "far"                          # "المكان بعيد"
    work_hours = "work_hours"            # "الوقت ما يناسب": work or the time does not suit
    fear = "fear"                        # afraid of the test or the result
    no_need = "no_need"                  # "I have no symptoms"
    needs_companion = "needs_companion"  # needs a companion / mahram
    embarrassment = "embarrassment"      # feels embarrassed
    cost_concern = "cost_concern"        # thinks it costs money
    sooner = "sooner"                    # wants an earlier appointment, even if paid
    language = "language"
    childcare = "childcare"              # no one to look after children or dependants
    already_screened = "already_screened"  # had it done recently somewhere else
    call_later = "call_later"            # busy now, call another time
    mistrust = "mistrust"                # not sure the call or the check is genuine
    other = "other"


class RecordBarrierIn(Strict):
    reason: Reason


class SolutionsIn(Strict):
    reason: Reason
    # another neighbourhood the person asked for, in their words ("الملقا", "Olaya", "حي العليا")
    district: str | None = Field(default=None, max_length=60)


class AppointmentIn(Strict):
    district: str | None = Field(default=None, max_length=60)


class ConfirmIn(Strict):
    choice: str = Field(pattern=r"^(held|of_[0-9a-f]{12})$")
    # the language the person spoke in the call; the confirmation and the app follow it
    language: str | None = Field(default=None, pattern=r"^(ar|en|ur|hi|bn|fil|id)$")


class TransportMode(str, Enum):
    car = "car"        # free car from Aoun / the Ministry, when the slot offers transport support
    metro = "metro"    # Riyadh Metro and buses: route in Google Maps, ticket in the Darb app
    uber = "uber"      # the person's own Uber, opened with the clinic already set as the destination


class Party(str, Enum):
    alone = "alone"            # "لحالي"
    group = "group"            # "معي واحد أو أكثر": family car
    wheelchair = "wheelchair"  # "معي كرسي متحرك"


class Pickup(str, Enum):
    on_time = "on_time"  # 30 minutes before the appointment
    early = "early"      # 60 minutes before


PICKUP_MIN = {Pickup.on_time: 30, Pickup.early: 60}


class TransportIn(Strict):
    mode: TransportMode
    party: Party = Party.alone
    pickup: Pickup = Pickup.on_time


class Pref(str, Enum):
    wheelchair_center = "wheelchair_center"      # "مركز يدعم الكرسي المتحرك"
    home_test = "home_test"                      # "فحص منزلي"
    companion_reminders = "companion_reminders"  # "مرافق من العائلة يستلم التنبيهات"
    female_doctor = "female_doctor"              # "طبيبة"
    virtual_consult = "virtual_consult"          # "استشارة فيديو قبل الفحص عبر صحتي" (free)


class PrefsIn(Strict):
    prefs: list[Pref] = Field(default_factory=list, max_length=4)


class NurseTopic(str, Enum):
    fear = "fear"
    medical_question = "medical_question"
    wants_human = "wants_human"


class NurseCallbackIn(Strict):
    topic: NurseTopic


# ---------- helpers ----------

def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _demo_now(request: Request) -> datetime:
    s = request.app.state.settings.demo_now
    return datetime.fromisoformat(s) if s else _now_utc().astimezone(RIYADH)


def label_ar(start_iso: str) -> str:
    d = datetime.fromisoformat(start_iso).astimezone(RIYADH)
    hour = d.hour % 12 or 12
    period = "الصبح" if d.hour < 12 else ("العصر" if d.hour < 17 else "المساء")
    minutes = f":{d.minute:02d}" if d.minute else ""
    return f"{AR_DAYS[d.weekday()]} {d.day} {AR_MONTHS[d.month - 1]}، الساعة {hour}{minutes} {period}"


def time_ar(d: datetime) -> str:
    d = d.astimezone(RIYADH)
    hour = d.hour % 12 or 12
    period = "الصبح" if d.hour < 12 else ("العصر" if d.hour < 17 else "المساء")
    return f"{hour}:{d.minute:02d} {period}"


def band(r) -> str:
    """morning | evening | weekend | day, for the 'what time suits you' question."""
    d = datetime.fromisoformat(r["start_local"])
    if d.weekday() in (4, 5):
        return "weekend"
    if d.hour < 12:
        return "morning"
    if d.hour >= 17:
        return "evening"
    return "day"


def _plan(c, call_id):
    c.execute("INSERT INTO call_plans (call_id) VALUES (?) ON CONFLICT DO NOTHING", (call_id,))
    return c.execute("SELECT * FROM call_plans WHERE call_id = ?", (call_id,)).fetchone()


def _prefs(row) -> list[str]:
    return [p for p in (row["prefs"] or "").split(",") if p]


def _target_slot(c, call_id, case_id):
    """The appointment the plan is about: the booking if there is one, else the held one."""
    return (c.execute("""SELECT sl.* FROM bookings b JOIN slots sl ON sl.id = b.slot_id
                         WHERE b.case_id = ? AND b.status = 'confirmed'""", (case_id,)).fetchone()
            or c.execute("""SELECT sl.* FROM holds h JOIN slots sl ON sl.id = h.slot_id
                            WHERE h.call_id = ? AND h.status = 'held'""", (call_id,)).fetchone())


DARB_IOS = "https://apps.apple.com/sa/app/id1549817739"
DARB_ANDROID = "https://play.google.com/store/apps/details?id=com.rcrc.riyadhjourneyplanner"


def ride_links(slot) -> dict:
    """Real links: Google Maps directions, Uber with the clinic as drop-off, and the Darb app."""
    if slot is None or not slot["lat"]:
        return {}
    from urllib.parse import quote
    lat, lon, name = slot["lat"], slot["lon"], slot["center"]
    return {
        "maps_drive": f"https://www.google.com/maps/dir/?api=1&destination={lat},{lon}&travelmode=driving",
        "maps_transit": f"https://www.google.com/maps/dir/?api=1&destination={lat},{lon}&travelmode=transit",
        "uber": ("https://m.uber.com/ul/?action=setPickup&pickup=my_location"
                 f"&dropoff[latitude]={lat}&dropoff[longitude]={lon}&dropoff[nickname]={quote(str(name or 'Aoun clinic'))}"),
        "darb_ios": DARB_IOS, "darb_android": DARB_ANDROID,
    }


def _ride_view(plan, slot) -> dict | None:
    if not plan or not plan["ride_mode"]:
        return None
    links = ride_links(slot)
    if plan["ride_mode"] == "metro":
        return {"mode": "metro", "note": "Riyadh Metro and buses: route opens in Google Maps, the ticket (from 4 SAR for 2 hours) in the Darb app",
                "links": links}
    if plan["ride_mode"] == "uber":
        return {"mode": "uber", "note": "Uber opens with the clinic already set as the destination; the fare is theirs", "links": links}
    out = {"mode": "car", "party": plan["ride_party"], "links": links}
    if slot is not None:
        out["pickup_at"] = time_ar(datetime.fromisoformat(slot["start_local"]) - timedelta(minutes=plan["pickup_minutes"] or 30))
    return out


def km(lat1, lon1, lat2, lon2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _session(request: Request, conversation_id: str):
    """Resolve the live call session bound to this ElevenLabs conversation.

    Real calls are bound when the server places them. In demo mode only, a test conversation
    (dashboard or web page) may claim the newest unbound session opened by staff in the last
    15 minutes. Every problem returns the same 403."""
    db = request.app.state.db
    ch = hash_token(conversation_id)
    row = db.one("SELECT * FROM call_sessions WHERE conv_hash = ?", ch)
    if row is None and request.app.state.settings.demo_mode:
        cutoff = (_now_utc() - timedelta(minutes=DEMO_CLAIM_MINUTES)).isoformat()
        with db.tx() as c:
            cand = c.execute("""SELECT id FROM call_sessions WHERE conv_hash IS NULL AND status = 'active'
                                AND NOT EXISTS (SELECT 1 FROM app_calls a WHERE a.call_id=call_sessions.id)
                                AND created_at >= ? ORDER BY created_at DESC LIMIT 1""", (cutoff,)).fetchone()
            if cand:
                c.execute("UPDATE call_sessions SET conv_hash = ? WHERE id = ?", (ch, cand["id"]))
        row = db.one("SELECT * FROM call_sessions WHERE conv_hash = ?", ch)
    if (row is None or row["status"] != "active"
            or datetime.fromisoformat(row["expires_at"]) < _now_utc()
            or row["tool_calls"] >= MAX_TOOL_CALLS_PER_CALL):
        raise HTTPException(status_code=403, detail="call_not_active")
    with db.tx() as c:
        c.execute("UPDATE call_sessions SET tool_calls = tool_calls + 1 WHERE id = ?", (row["id"],))
    return row


def _event(c, case_id, type_, source="voice_agent", booking_id=None, detail=None):
    c.execute("INSERT INTO events VALUES (?,?,?,?,?,?,?)",
              (new_id("ev"), case_id, booking_id, type_, source, detail, _now_utc().isoformat()))


def _case(db, case_id):
    return db.one("""SELECT c.*, r.district, r.contact_permission, r.phone_enc
                     FROM cases c JOIN residents r ON r.id = c.resident_id WHERE c.id = ?""", case_id)


def _person(db_or_c, case_id: str):
    q = "SELECT r.*, c.screening AS case_screening FROM cases c JOIN residents r ON r.id = c.resident_id WHERE c.id = ?"
    return db_or_c.execute(q, (case_id,)).fetchone() if hasattr(db_or_c, "execute") and not hasattr(db_or_c, "one") else db_or_c.one(q, case_id)


def _cost(r, person) -> dict:
    """Cost for the agent to say: free through Sehhaty, or the price and what insurance covers. Never ID data."""
    fkind = catalog.facility(r["facility_id"])["kind"] if r["facility_id"] else "phc"
    q = catalog.quote(fkind, r["kind"], person["case_screening"] if person else r["screening"], person)
    say = ("free, booked through Sehhaty" if q["free"] else
           f"paid private clinic: price SAR {q['price']}, insurance pays {q['insurance_pays']}, they pay SAR {q['you_pay']}"
           if q["basis"] == "insurance" else f"paid private clinic: SAR {q['price']}, no insurance on their Sehhaty record")
    return {"cost": "free" if q["free"] else "paid", "price_sar": q["price"], "you_pay_sar": q["you_pay"],
            "insurance_pays_sar": q["insurance_pays"], "cost_say": say, "cost_ar": q["note_ar"],
            "private_clinic": fkind in ("private_clinic", "private_hospital")}


def _slot_view(r, person=None) -> dict:
    extra = {}
    if r["doctor_id"]:
        d = catalog.doctor(r["doctor_id"])
        extra = {"doctor": d["name_ar"], "doctor_en": d["name_en"], "clinic": d["clinic_ar"], "clinic_en": d["clinic_en"]}
    return {"center": r["center"], "when": label_ar(r["start_local"]), "place_kind": r["kind"], **extra,
            "time_band": band(r),
            "mobile_clinic": r["kind"] == "mobile_clinic", "female_staff": bool(r["female_staff"]),
            "companion_welcome": bool(r["companion_ok"]), "transport_available": bool(r["transport"]),
            **_cost(r, person)}


def _norm_district(text: str) -> str:
    t = (text or "").strip().lower().replace("-", " ")
    for w in ("حي ", "district", "neighbourhood", "neighborhood"):
        t = t.replace(w, " ")
    t = " ".join(t.split())
    for p in ("al ", "ال", "el "):
        if t.startswith(p):
            t = t[len(p):]
    return t.replace(" ", "").replace("ة", "ه").replace("أ", "ا").replace("إ", "ا")


def match_district(text: str | None) -> str | None:
    """The district a person named, in Arabic or English, or None."""
    if not text:
        return None
    want = _norm_district(text)
    for key, (ar, en, _, _) in catalog.DISTRICTS.items():
        if want and want in (_norm_district(ar), _norm_district(en), _norm_district(key)):
            return key
    return None


def nearest_district(lat: float, lon: float) -> str:
    return min(catalog.DISTRICTS, key=lambda k: km(lat, lon, catalog.DISTRICTS[k][2], catalog.DISTRICTS[k][3]))


def _call_district(request: Request, call_id: str, case) -> str:
    """Where to look for appointments in this call: a neighbourhood they asked for or where their phone is, else home."""
    return getattr(request.app.state, "call_district", {}).get(call_id) or case["district"]


def _set_call_district(request: Request, call_id: str, district: str) -> None:
    if not hasattr(request.app.state, "call_district"):
        request.app.state.call_district = {}
    request.app.state.call_district[call_id] = district


def _districts_ar() -> str:
    return "، ".join(v[0] for v in catalog.DISTRICTS.values())


def place_hold(c, call_id: str, case_id: str, district: str, screening: str, now: datetime) -> bool:
    """Hold the earliest open center slot for this case when the call starts (used by /admin/calls)."""
    for r in c.execute("""SELECT * FROM slots WHERE district = ? AND screening IN (?, 'general') AND kind = 'center'
                          AND remaining > 0 ORDER BY screening = 'general', start_local""", (district, screening)).fetchall():
        if datetime.fromisoformat(r["start_local"]) <= now:
            continue
        if c.execute("UPDATE slots SET remaining = remaining - 1 WHERE id = ? AND remaining > 0",
                     (r["id"],)).rowcount == 1:
            c.execute("INSERT INTO holds VALUES (?,?,?,?,?,?)",
                      (new_id("hd"), call_id, case_id, r["id"], "held",
                       (_now_utc() + timedelta(hours=48)).isoformat()))
            return True
    return False


# What each reason gets offered, as in the prototype call. Filters run over open future slots in the
# person's district. "pick" chooses one slot per tag so the agent can ask the prototype's question
# ("morning, evening or weekend?", "mobile clinic or at home?") and book the matching one.
SOLUTIONS = {
    Reason.transport: ("Keep the held appointment and arrange the trip: a car to the door or the metro.", None),
    Reason.far: ("Two closer choices: the mobile clinic by the neighbourhood mosque, or a test at home.",
                 lambda s, d: s["kind"] in ("mobile_clinic", "home_visit")),
    Reason.work_hours: ("Another time: early morning, after Maghrib, or the weekend.",
                        lambda s, d: s["kind"] == "center" and band(s) in ("morning", "evening", "weekend")),
    Reason.fear: ("Keep the appointment: a tiny finger-prick, two minutes, a kind female doctor.", None),
    Reason.no_need: ("Keep the appointment: some conditions come quietly with no symptoms; finding them early keeps you well for years.", None),
    Reason.childcare: ("A mobile clinic close to home, or an evening time.",
                       lambda s, d: s["kind"] == "mobile_clinic" or (s["kind"] == "center" and d.hour >= 17)),
    Reason.needs_companion: ("Appointments where a companion is welcome, with two places together.",
                             lambda s, d: s["kind"] == "center" and s["companion_ok"]),
    Reason.embarrassment: ("Appointments with female staff and a private room.",
                           lambda s, d: s["kind"] == "center" and s["female_staff"]),
    Reason.cost_concern: ("Keep the appointment: at the Ministry health center, booked through Sehhaty, the screening is "
                          "completely free. Only private clinics cost money, and their insurance would pay part.", None),
    Reason.sooner: ("The earliest free time at a Ministry center, and the earliest at a private clinic (paid; say the "
                    "price and what insurance covers).", lambda s, d: s["kind"] == "center"),
    Reason.language: ("Keep the appointment: an interpreter in their language will be at the center.", None),
    Reason.already_screened: ("Thank them. No new appointment is needed now; they can ask their doctor to add the "
                              "result in the app. Offer to remind them when the next check is due.", None),
    Reason.call_later: ("Ask which time suits them and say Rufaida will call back then. Keep the held appointment "
                        "if they want it.", None),
    Reason.mistrust: ("Explain simply: this is the Ministry of Health's early screening, free, booked in Sehhaty, and "
                      "results go only to them and their doctor. Never ask for passwords or codes. Offer a free video "
                      "consultation with a doctor first, then the next open times.", lambda s, d: s["kind"] == "center"),
    Reason.other: ("The next open times.", lambda s, d: s["kind"] == "center"),
}
ONE_PER_TAG = {Reason.far: "place_kind", Reason.work_hours: "time_band"}


# ---------- tools ----------

@router.post("/get_appointment")
def get_appointment(body: AppointmentIn, request: Request):
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    if body.district:
        asked = match_district(body.district)
        if asked is None:
            return {"held": False, "district_found": False, "available_districts": _districts_ar(),
                    "message": "That neighbourhood is not covered yet. Name the covered ones briefly and ask which suits them."}
        _set_call_district(request, s["id"], asked)
    want = _call_district(request, s["id"], _case(db, s["case_id"]))
    with db.tx() as c:  # move the held appointment to the neighbourhood they want (asked, or where the phone is)
        h0 = c.execute("""SELECT h.id, h.slot_id, sl.district FROM holds h JOIN slots sl ON sl.id = h.slot_id
                          WHERE h.call_id = ? AND h.status = 'held'""", (s["id"],)).fetchone()
        if h0 is None or h0["district"] != want:
            case0 = _case(db, s["case_id"])
            if h0 is None:
                if not c.execute("SELECT 1 FROM holds WHERE call_id = ?", (s["id"],)).fetchone():
                    place_hold(c, s["id"], s["case_id"], want, case0["screening"], _demo_now(request))
            else:
                now0 = _demo_now(request)
                for r in c.execute("""SELECT * FROM slots WHERE district = ? AND screening IN (?, 'general') AND kind = 'center'
                                      AND remaining > 0 ORDER BY screening = 'general', start_local""",
                                   (want, case0["screening"])).fetchall():
                    if datetime.fromisoformat(r["start_local"]) <= now0:
                        continue
                    if c.execute("UPDATE slots SET remaining = remaining - 1 WHERE id = ? AND remaining > 0", (r["id"],)).rowcount == 1:
                        c.execute("UPDATE slots SET remaining = remaining + 1 WHERE id = ?", (h0["slot_id"],))
                        c.execute("UPDATE holds SET slot_id = ? WHERE id = ?", (r["id"], h0["id"]))
                        break
    with db.tx() as c:  # the person picked up and is talking (counted once per call)
        if not c.execute("SELECT 1 FROM events WHERE case_id = ? AND type = 'call_answered' AND detail = ?",
                         (s["case_id"], s["id"])).fetchone():
            _event(c, s["case_id"], "call_answered", detail=s["id"])
            link.record_case(c, s["case_id"], "answered")
    from .coordination.dialogue import configured
    permission = db.one("""SELECT cp.allow_model FROM care_permissions cp JOIN cases sc ON sc.resident_id=cp.resident_id
                           WHERE sc.id=?""", s["case_id"])
    allow_turn = bool(permission and permission["allow_model"] and configured())
    h = db.one("""SELECT h.status, sl.* FROM holds h JOIN slots sl ON sl.id = h.slot_id
                  WHERE h.call_id = ?""", s["id"])
    if h is None or h["status"] != "held":
        return {"held": False, "allow_coordinate_turn": allow_turn, "district": DISTRICT_AR.get(want, ""),
                "message": "No appointment is held. Use their stated time preference or ask once if unknown, then get_solutions with reason work_hours."}
    district = h["district"]
    person = _person(db, s["case_id"])
    ins = catalog.insurance(person)
    return {"held": True, "allow_coordinate_turn": allow_turn, **_slot_view(h, person), "district": DISTRICT_AR.get(district, ""),
            "other_districts": "If they want another neighbourhood, call get_appointment (or get_solutions) with district set to its name. Covered: " + _districts_ar(),
            "booked_through": "Sehhaty (the appointment will appear in their Sehhaty app too)",
            "insurance_on_file": bool(ins), "insurance_copay_percent": ins["copay_pct"] if ins else None,
            "message": "Say you arranged a simple check-up, then the day, time and center, that it is free through "
                       "Sehhaty, and ask if that time suits them. Never ask for ID or insurance numbers: Aoun already "
                       "has what it needs from Sehhaty."}


@router.post("/confirm_booking")
def confirm_booking(body: ConfirmIn, request: Request):
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    with db.tx() as c:
        if c.execute("SELECT 1 FROM bookings WHERE case_id = ? AND status = 'confirmed'",
                     (s["case_id"],)).fetchone():
            b = c.execute("""SELECT b.id AS booking_id, sl.* FROM bookings b JOIN slots sl ON sl.id = b.slot_id
                             WHERE b.case_id = ? AND b.status = 'confirmed'""", (s["case_id"],)).fetchone()
            return {"status": "confirmed", "booking_ref": b["booking_id"], **_slot_view(b, _person(db, s["case_id"])), "replayed": True}
        from .coordination.common import case_context, eligibility
        current = case_context(c, s["case_id"])
        if not current["contact_permission"] or eligibility(current, _demo_now(request)) != "eligible":
            raise HTTPException(409, "screening_not_open")
        hold = c.execute("SELECT * FROM holds WHERE call_id = ?", (s["id"],)).fetchone()

        if body.choice == "held":
            if hold is None or hold["status"] != "held":
                raise HTTPException(409, "no_held_appointment: offer solutions instead")
            slot_id, offer_id = hold["slot_id"], "held_" + hold["id"]
            c.execute("UPDATE holds SET status = 'confirmed' WHERE id = ?", (hold["id"],))
        else:
            offer = c.execute("SELECT * FROM offers WHERE id = ? AND call_id = ?", (body.choice, s["id"])).fetchone()
            if offer is None:  # only options offered in THIS call can be booked
                raise HTTPException(409, "option_not_found: call get_solutions again")
            if c.execute("UPDATE slots SET remaining = remaining - 1 WHERE id = ? AND remaining > 0",
                         (offer["slot_id"],)).rowcount != 1:
                raise HTTPException(409, "slot_taken: apologise and offer another option")
            if hold is not None and hold["status"] == "held":  # give the held place back
                c.execute("UPDATE slots SET remaining = remaining + 1 WHERE id = ?", (hold["slot_id"],))
                c.execute("UPDATE holds SET status = 'released' WHERE id = ?", (hold["id"],))
            slot_id, offer_id = offer["slot_id"], offer["id"]

        bid = new_id("bk")
        c.execute("INSERT INTO bookings (id,case_id,slot_id,offer_id,status,confirmed_at,sehhaty_ref) VALUES (?,?,?,?,?,?,?)",
                  (bid, s["case_id"], slot_id, offer_id, "confirmed", _now_utc().isoformat(), sehhaty.client().book(None, None)))
        c.execute("UPDATE cases SET status = 'booked' WHERE id = ?", (s["case_id"],))
        c.execute("UPDATE call_sessions SET outcome = 'booked' WHERE id = ?", (s["id"],))
        _event(c, s["case_id"], "booking_confirmed", booking_id=bid)
        link.record(c, c.execute("SELECT r.district FROM cases x JOIN residents r ON r.id = x.resident_id WHERE x.id = ?", (s["case_id"],)).fetchone()["district"], "booked")
        slot = c.execute("SELECT * FROM slots WHERE id = ?", (slot_id,)).fetchone()
        from .coordination.individual import booking_followup
        from .coordination.common import clock
        booking_followup(c, s["case_id"], bid, slot["start_local"], clock(request.app.state.settings))
        plan = _plan(c, s["id"])
        if slot["kind"] == "home_visit" and plan["ride_mode"]:
            c.execute("UPDATE call_plans SET ride_mode = NULL, ride_party = NULL, pickup_minutes = NULL WHERE call_id = ?", (s["id"],))
        c.execute("UPDATE call_plans SET booking_id = ? WHERE call_id = ?", (bid, s["id"]))
        plan = _plan(c, s["id"])
        _sync_support(c, s["case_id"], plan)
        lang = body.language or s["language"] or "ar"
        c.execute("UPDATE residents SET language = ? WHERE id = (SELECT resident_id FROM cases WHERE id = ?)",
                  (lang, s["case_id"]))
        c.execute("UPDATE call_sessions SET language = ? WHERE id = ?", (lang, s["id"]))
        # What worked: the reason they gave in this call, and what they chose in the end.
        bar = c.execute("SELECT reason FROM barriers WHERE call_id = ?", (s["id"],)).fetchone()
        link.record_case(c, s["case_id"], "resolved", f"{bar['reason'] if bar else 'none'}:{_solution_kind(slot, plan)}")
        link.record_case(c, s["case_id"], "lang", lang)
    send_booking_text(request, s["case_id"], slot, lang)
    person = _person(db, s["case_id"])
    ref = db.one("SELECT sehhaty_ref FROM bookings WHERE id = ?", bid)["sehhaty_ref"]
    return {"status": "confirmed", "booking_ref": bid, "sehhaty_ref": ref, **_slot_view(slot, person), "language": lang,
            "ride": _ride_view(plan, slot), "prefs": _prefs(plan),
            "message": "Say it is confirmed and the full plan is in the Aoun app, a reminder comes a day before, then say goodbye and end the call."}


def _solution_kind(slot, plan) -> str:
    """A fixed label for what the person finally chose (no times or places)."""
    hour = datetime.fromisoformat(slot["start_local"]).hour
    if slot["kind"] == "home_visit":
        return "home_visit"
    if slot["kind"] == "mobile_clinic":
        return "mobile_clinic"
    if slot["facility_id"] in catalog.PAID_FACILITIES:
        return "private"
    if plan["ride_mode"]:
        return "ride"
    if hour >= 17 or datetime.fromisoformat(slot["start_local"]).weekday() in (4, 5):
        return "after_work"
    if Pref.female_doctor.value in _prefs(plan) or slot["female_staff"]:
        return "female_doctor"
    return "same_time" if slot["kind"] == "center" else "other"


def booking_text(slot, lang: str) -> str:
    """The confirmation the person receives, in the language they spoke."""
    lang = lang if lang in catalog.LANGS else "ar"
    doc = ""
    if slot["doctor_id"]:
        d = catalog.doctor(slot["doctor_id"])
        doc = catalog.WITH_DOCTOR[lang].format(d=d["name_ar"] if lang == "ar" else d["name_en"])
    place = slot["center"]
    if lang != "ar" and slot["facility_id"]:
        place = catalog.facility(slot["facility_id"])["name_en"]
        if slot["kind"] == "home_visit":
            place = "your home"
        elif slot["kind"] == "mobile_clinic":
            place = "the mobile clinic by the district mosque"
    return catalog.BOOKED_SMS[lang].format(when=catalog.when_text(slot["start_local"], lang), place=place, doctor=doc)


def send_booking_text(request: Request, case_id: str, slot, lang: str) -> bool:
    st = request.app.state.settings
    db = request.app.state.db
    text = booking_text(slot, lang)
    with db.tx() as c:
        _event(c, case_id, "booking_text", detail=lang)
    if not st.sms_ready:
        return False
    phone = request.app.state.vault.decrypt(_case(db, case_id)["phone_enc"])
    if phone == "SIMULATED":
        return False
    try:
        r = httpx.post(f"https://api.twilio.com/2010-04-01/Accounts/{st.twilio_sid}/Messages.json",
                       data={"To": phone, "From": st.twilio_from, "Body": text},
                       auth=(st.twilio_sid, st.twilio_token), timeout=10)
        return r.status_code < 300
    except httpx.HTTPError:
        return False


@router.post("/record_barrier")
def record_barrier(body: RecordBarrierIn, request: Request):
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    case = _case(db, s["case_id"])
    with db.tx() as c:
        c.execute("""INSERT INTO barriers VALUES (?,?,?,?,?)
                     ON CONFLICT(call_id) DO UPDATE SET reason = excluded.reason""",
                  (s["id"], s["case_id"], case["district"], body.reason.value, _now_utc().isoformat()))
        _event(c, s["case_id"], "barrier_reported", detail=body.reason.value)
        link.record(c, case["district"], "barrier", body.reason.value)
    return {"status": "recorded", "message": "Now call get_solutions with the same reason and offer its choices."}


@router.post("/send_location_link")
def send_location_link(body: Empty, request: Request):
    """Text a one-time link. Opening it asks the phone for permission; the server keeps only the
    distance to the nearest center and discards the coordinates."""
    s = _session(request, body.conversation_id)
    st = request.app.state.settings
    db = request.app.state.db
    with db.tx() as c:
        row = c.execute("SELECT location FROM app_calls WHERE call_id=?", (s["id"],)).fetchone()
        if row:
            if row["location"] == "idle":
                c.execute("UPDATE app_calls SET location='asked' WHERE call_id=?", (s["id"],))
            return {"status":"in_app","location":row["location"] if row["location"]!="idle" else "asked",
                    "message":"The app asks the resident directly. Continue without location if they decline."}
    from .demo import ask_in_app  # the prototype page answers on the phone itself (demo mode only)
    if st.demo_mode:
        answer = ask_in_app(request, s["id"])
        if answer == "allowed":
            return {"sent": True, "say": "الله يعطيك العافية، وصلني موقعك.",
                    "message": "They allowed location in the app. Say the line, then call get_appointment straight away."}
        if answer == "refused":
            return {"sent": False, "message": "They did not allow location. Say it is fine and use their registered district, then call get_appointment."}
    code = secrets_token()
    with db.tx() as c:
        c.execute("INSERT INTO location_links VALUES (?,?,?,0)",
                  (hash_token(code), s["id"], (_now_utc() + timedelta(minutes=LOCATION_LINK_MINUTES)).isoformat()))
    sent = False
    if st.sms_ready and st.public_base_url:
        phone = request.app.state.vault.decrypt(_case(db, s["case_id"])["phone_enc"])
        if phone == "SIMULATED":
            return {"sent": False, "message": "Use the registered district for the rehearsal."}
        text = f"عون - وزارة الصحة: لمشاركة موقعك مرة وحدة اضغط {st.public_base_url}/l/{code}"
        try:
            r = httpx.post(f"https://api.twilio.com/2010-04-01/Accounts/{st.twilio_sid}/Messages.json",
                           data={"To": phone, "From": st.twilio_from, "Body": text},
                           auth=(st.twilio_sid, st.twilio_token), timeout=10)
            sent = r.status_code < 300
        except httpx.HTTPError:
            sent = False
    request.app.state.last_location_code = code  # for local demos and tests only; never returned to the agent
    if sent:
        say = ("الله يعطيك العافية. أرسلت لك رسالة فيها رابط، افتحه ووافق." if s["agent"] == "rafeed"
               else "الله يعطيك العافية. أرسلت لك رسالة فيها رابط، افتحيه ووافقي.")
        return {"sent": True, "say": say,
                "message": "A text message has arrived; they tap it and allow location. Continue meanwhile."}
    return {"sent": False, "message": "The link could not be sent. Do not mention it again; continue with get_solutions."}


@router.post("/get_solutions")
def get_solutions(body: SolutionsIn, request: Request):
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    case = _case(db, s["case_id"])
    if not case["contact_permission"]:
        raise HTTPException(status_code=403, detail="call_not_active")
    plan, rule = SOLUTIONS[body.reason]
    elsewhere = False
    if body.district:
        asked = match_district(body.district)
        if asked is None:
            return {"plan": plan, "options": [], "extras": [], "district_found": False, "available_districts": _districts_ar(),
                    "message": "That neighbourhood is not covered yet. Name the covered ones briefly and ask which suits them."}
        _set_call_district(request, s["id"], asked)
    want = _call_district(request, s["id"], case)
    if want != case["district"]:
        elsewhere = True
        case = dict(case)
        case["district"] = want
        if rule is None:
            rule = lambda r, d: r["kind"] != "home_visit"  # noqa: E731  any visit they can go to there
    fresh = db.one("SELECT distance_km FROM call_sessions WHERE id = ?", s["id"])
    distance = fresh["distance_km"]
    now = _demo_now(request)

    held = db.one("""SELECT sl.* FROM holds h JOIN slots sl ON sl.id = h.slot_id
                     WHERE h.call_id = ? AND h.status = 'held'""", s["id"])
    if held is not None and held["district"] != want:
        held = None
    person = _person(db, s["case_id"])
    picked = []
    if rule is not None:
        rows = db.all("""SELECT * FROM slots WHERE district = ? AND screening IN (?, 'general') AND remaining > 0
                         AND (facility_id IS NULL OR facility_id NOT IN ('C-NAKHEEL','C-SHIFA','H-RAAYA'))
                         ORDER BY screening = 'general', start_local""", case["district"], case["screening"])
        seen = set()
        tag = ONE_PER_TAG.get(body.reason)
        for r in rows:
            d = datetime.fromisoformat(r["start_local"])
            if d <= now or (held is not None and r["id"] == held["id"]) or not rule(r, d):
                continue
            if tag:
                key = _slot_view(r, person)[tag]
                if key in seen:
                    continue
                seen.add(key)
            picked.append(r)
        if body.reason == Reason.childcare and distance is not None:
            picked.sort(key=lambda r: (r["kind"] != "mobile_clinic", r["start_local"]))
        if body.reason == Reason.work_hours:
            order = {"morning": 0, "evening": 1, "weekend": 2}
            picked.sort(key=lambda r: order[band(r)])
        if body.reason == Reason.far:
            picked.sort(key=lambda r: r["kind"] != "mobile_clinic")
        picked = picked[:MAX_OPTIONS]
        if body.reason == Reason.sooner:
            picked = picked[:1]
        # A paid private-clinic choice when the free ones do not fit: earlier, very late, or on Friday.
        if body.reason in (Reason.sooner, Reason.work_hours):
            for r in db.all("""SELECT * FROM slots WHERE facility_id IN ('C-NAKHEEL','C-SHIFA','H-RAAYA') AND screening IN (?, 'general')
                               AND remaining > 0 ORDER BY start_local""", case["screening"]):
                d = datetime.fromisoformat(r["start_local"])
                if d > now and (body.reason == Reason.sooner or d.hour >= 21 or d.weekday() == 4):
                    picked.append(r)
                    break

    options = []
    with db.tx() as c:
        if not elsewhere and body.reason in (Reason.work_hours, Reason.far, Reason.transport) and c.execute(
                "SELECT 1 FROM screening_program WHERE case_id=?", (s["case_id"],)).fetchone():
            from .coordination.individual import ranked_slots
            from .coordination.common import trace
            saved = c.execute("SELECT * FROM behavior_memory WHERE case_id=?", (s["case_id"],)).fetchone()
            ranked = ranked_slots(c, case, now,
                                  evening=body.reason == Reason.work_hours or bool(saved and saved["evening"]),
                                  ride=body.reason == Reason.transport or bool(saved and saved["ride"]),
                                  step_free=bool(saved and saved["step_free"]))
            if ranked:
                picked = [r for r in ranked if held is None or r["id"] != held["id"]][:MAX_OPTIONS]
            trace(c, "resource", "search_slots", s["case_id"], "voice_barrier_and_preferences", now)
        if rule is None and held is not None:
            options.append({"choice": "held", **_slot_view(held, person)})
        for r in picked:
            oid = new_id("of")
            c.execute("INSERT INTO offers VALUES (?,?,?,?)", (oid, s["id"], r["id"], _now_utc().isoformat()))
            options.append({"choice": oid, **_slot_view(r, person)})
        if body.reason == Reason.fear:  # the prototype adds a female doctor for them
            p = _plan(c, s["id"])
            prefs = _prefs(p)
            if Pref.female_doctor.value not in prefs:
                prefs.append(Pref.female_doctor.value)
                c.execute("UPDATE call_plans SET prefs = ? WHERE call_id = ?", (",".join(prefs), s["id"]))
    extras = []
    if body.reason == Reason.transport and held is not None:
        start = datetime.fromisoformat(held["start_local"])
        free_car = bool(held["transport"])
        extras.append("Skip details already supplied. Ask only the next missing detail in each turn. First ask how they prefer to get there: "
                      + ("a free car from Aoun (available for this visit), " if free_car else "")
                      + "the Riyadh Metro (route in Google Maps, ticket from 4 riyals in the Darb app), or their own Uber "
                      "(it opens with the clinic set as the destination). Mention the free car first when available. "
                      "For a car, party (alone, with someone, a wheelchair); pickup choices: "
                      f"{time_ar(start - timedelta(minutes=30))} (pickup on_time) or "
                      f"{time_ar(start - timedelta(minutes=60))} (pickup early). Then call request_transport with mode car, metro or uber. "
                      "Say the links (Google Maps, Uber, Darb) will be in their Aoun app and text message.")
    if body.reason == Reason.fear:
        extras.append("A female doctor is now in their preferences. Reassure them; no need to ask anything else.")
    if body.reason == Reason.no_need:
        extras.append("Give a brief explanation, then wait. Explore a concern only if the person raises it.")
    if body.reason in (Reason.fear, Reason.no_need, Reason.embarrassment):
        extras.append("You may also offer a free video consultation with a doctor through Sehhaty before the test "
                      "(set_preferences with virtual_consult).")
    if any(o.get("cost") == "paid" for o in options):
        extras.append("Offer the free choices first. For a paid private-clinic choice, say clearly it is a private clinic, "
                      "the price, what their insurance covers and what they pay (cost_say). Book it only if they accept the cost.")
    if body.reason == Reason.cost_concern:
        extras.append("Reassure them: Ministry health centers, mobile clinics, home care and video consultations booked "
                      "through Sehhaty are free.")
    if elsewhere:
        extras.append(f"These options are in {DISTRICT_AR.get(want, want)}, the neighbourhood they asked for (or where their phone is).")
    district = want
    support = [iv["title_en"] for iv in link.active(db, district) if iv["kind"] in ("mobile_clinic", "evening_hours", "transport")]
    if support:
        extras.append("The Ministry has just approved for this district: " + ", ".join(support) +
                      ". Mention it if it helps (new mobile clinic or evening times are already in the options; "
                      "with transport support the ride is free).")
    return {
        "plan": plan,
        "options": options,
        "location_shared": distance is not None,
        "nearest_center_km": round(distance, 1) if distance is not None else None,
        "extras": extras,
        "message": ("Use the preferences already given. Present at most two matching options, one per bullet, and ask one choice question. "
                    "Save any requested support. Read back the selected visit and cost once. After clear consent for this exact visit, "
                    "call confirm_booking once with the chosen choice value.")
                   if options else "No matching times. Offer a nurse callback or a call back later.",
    }


def _sync_support(c, case_id, plan):
    """Keep the ride on the booking in step with the plan (only once something is booked)."""
    b = c.execute("""SELECT b.id, b.slot_id, sl.transport FROM bookings b JOIN slots sl ON sl.id = b.slot_id
                     WHERE b.case_id = ? AND b.status = 'confirmed'""", (case_id,)).fetchone()
    if b is None or not plan["ride_mode"]:
        return None
    if plan["ride_mode"] == "metro":
        status = "metro_plan_sent"
    else:
        status = "ride_requested" if b["transport"] else "ride_unavailable"
    from .coordination.access_campaigns import claim_ride, release_ride
    if plan["ride_mode"] == "car" and b["transport"]:
        claim_ride(c, b["id"], b["slot_id"])
    else:
        release_ride(c, b["id"])
    kind = plan["ride_mode"] + (":" + plan["ride_party"] if plan["ride_mode"] == "car" else "")
    c.execute("""INSERT INTO support_requests VALUES (?,?,?,?)
                 ON CONFLICT(booking_id) DO UPDATE SET kind = excluded.kind, status = excluded.status""",
              (new_id("sr"), b["id"], kind, status))
    _event(c, case_id, "transport_" + status, booking_id=b["id"])
    return status


@router.post("/request_transport")
def request_transport(body: TransportIn, request: Request):
    """Add the trip to the plan. It is held tentatively and goes through when the booking is confirmed."""
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    with db.tx() as c:
        _plan(c, s["id"])
        car = body.mode == TransportMode.car
        c.execute("""UPDATE call_plans SET ride_mode = ?, ride_party = ?, pickup_minutes = ?
                     WHERE call_id = ?""",
                  (body.mode.value, body.party.value if car else None,
                   PICKUP_MIN[body.pickup] if car else None, s["id"]))
        if car and body.party == Party.wheelchair:
            p = _plan(c, s["id"])
            prefs = _prefs(p)
            if Pref.wheelchair_center.value not in prefs:
                c.execute("UPDATE call_plans SET prefs = ? WHERE call_id = ?",
                          (",".join(prefs + [Pref.wheelchair_center.value]), s["id"]))
        plan = _plan(c, s["id"])
        slot = _target_slot(c, s["id"], s["case_id"])
        status = _sync_support(c, s["case_id"], plan)
        link.record_case(c, s["case_id"], "ride", body.mode.value if not car or body.party != Party.wheelchair else "car_wheelchair")
    return {"transport_status": status or "held_until_confirmed", "ride": _ride_view(plan, slot),
            "message": "Say it is booked tentatively and goes through when they confirm. Then call set_preferences."}


@router.post("/set_preferences")
def set_preferences(body: PrefsIn, request: Request):
    """The prototype's 'anything to make your day easier?' step. Replaces the previous choice,
    except a female doctor or wheelchair-ready center already added by the flow is kept."""
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    case = _case(db, s["case_id"])
    home = None
    with db.tx() as c:
        p = _plan(c, s["id"])
        keep = [x for x in _prefs(p) if x in (Pref.female_doctor.value, Pref.wheelchair_center.value)]
        before = set(_prefs(p))
        chosen = list(dict.fromkeys(keep + [x.value for x in body.prefs]))
        c.execute("UPDATE call_plans SET prefs = ? WHERE call_id = ?", (",".join(chosen), s["id"]))
        for code in chosen:
            if code not in before:
                link.record(c, case["district"], "pref", code)
        if Pref.home_test.value in chosen:
            r = c.execute("""SELECT * FROM slots WHERE district = ? AND screening = ? AND kind = 'home_visit'
                             AND remaining > 0 ORDER BY start_local LIMIT 1""",
                          (case["district"], case["screening"])).fetchone()
            if r is not None:
                oid = new_id("of")
                c.execute("INSERT INTO offers VALUES (?,?,?,?)", (oid, s["id"], r["id"], _now_utc().isoformat()))
                home = {"choice": oid, **_slot_view(r, _person(db, s["case_id"]))}
                c.execute("UPDATE call_plans SET ride_mode = NULL, ride_party = NULL, pickup_minutes = NULL WHERE call_id = ?",
                          (s["id"],))
    msg = "Now read the plan back: day and time, place, the trip, the companion, the preferences. Then ask: shall we confirm?"
    if Pref.virtual_consult.value in chosen:
        msg = ("A free video consultation through Sehhaty is added: the doctor calls them the evening before the test. " + msg)
    if Pref.companion_reminders.value in chosen:
        msg = ("Never ask for the companion's name or number: they pick the companion in the Aoun app, who gets "
               "reminders only and never results. " + msg)
    return {"prefs": chosen, "home_visit_option": home, "message": msg}


@router.post("/request_nurse_callback")
def request_nurse_callback(body: NurseCallbackIn, request: Request):
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    with db.tx() as c:
        from .coordination.followup import callback
        _, created = callback(c, s["case_id"], body.topic.value, _now_utc() + timedelta(hours=1))
        if created:
            _event(c, s["case_id"], "nurse_callback_requested", detail=body.topic.value)
            link.record_case(c, s["case_id"], "nurse", body.topic.value)
    return {"status": "scheduled", "callback": "within one hour"}


@router.post("/opt_out")
def opt_out(body: Empty, request: Request):
    s = _session(request, body.conversation_id)
    db = request.app.state.db
    with db.tx() as c:
        c.execute("""UPDATE residents SET contact_permission = 0
                     WHERE id = (SELECT resident_id FROM cases WHERE id = ?)""", (s["case_id"],))
        c.execute("UPDATE tasks SET state = 'cancelled' WHERE case_id = ? AND state = 'pending'", (s["case_id"],))
        from .coordination.device import revoke
        revoke(c, c.execute("SELECT resident_id FROM cases WHERE id=?", (s["case_id"],)).fetchone()["resident_id"])
        hold = c.execute("SELECT * FROM holds WHERE call_id = ? AND status = 'held'", (s["id"],)).fetchone()
        if hold:
            c.execute("UPDATE slots SET remaining = remaining + 1 WHERE id = ?", (hold["slot_id"],))
            c.execute("UPDATE holds SET status = 'released' WHERE id = ?", (hold["id"],))
        c.execute("UPDATE call_sessions SET outcome = 'opted_out' WHERE id = ?", (s["id"],))
        c.execute("UPDATE outreach SET status='cancelled' WHERE case_id=? AND status='pending'", (s["case_id"],))
        _event(c, s["case_id"], "opted_out")
        link.record_case(c, s["case_id"], "opted_out")
    return {"status": "opted_out", "message": "Confirm kindly that they will not be called again, then say goodbye."}
