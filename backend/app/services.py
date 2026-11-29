"""Sehhaty-style services in the Aoun app, in a simpler form: vital signs, vaccinations, video consultations and
sick leaves. Everything for a demo person is invented and deterministic. Medical reports come from the health
record (`/patient/records`), so they are not repeated here.

Vital-sign flags use common adult cut-offs (blood pressure: ACC/AHA categories; glucose: ADA fasting and random
thresholds; BMI: WHO bands; waist: WHO). They help the person read a number; they are not a diagnosis.
"""
import random
import secrets
from datetime import date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import catalog
from .coordination.common import clock
from .patient import current_patient
from .security import new_id

router = APIRouter(prefix="/patient")


def _now(request):
    return clock(request.app.state.settings)


def _ref(prefix):
    return prefix + "-" + str(secrets.randbelow(10**8)).zfill(8)


# ---------- seed for a demo person ----------

VACCINES = {
    # code: (ar, en, doses in a full series, months between boosters or None)
    "influenza": ("الإنفلونزا الموسمية", "Seasonal influenza", 1, 12),
    "covid19": ("كوفيد-19", "COVID-19", 3, 12),
    "tdap": ("الكزاز والدفتيريا والسعال الديكي", "Tetanus, diphtheria, pertussis", 1, 120),
    "hepb": ("التهاب الكبد ب", "Hepatitis B", 3, None),
    "pneumococcal": ("المكورات الرئوية", "Pneumococcal", 1, None),
}


def seed(c, resident_id: str, today: date) -> None:
    rnd = random.Random("services-" + resident_id)
    # Vital signs: a few clinic readings and some of the person's own, over the last months.
    rows = []
    for months, sbp, dbp in ((7, 134, 86), (4, 128, 82), (1, 126, 79)):
        rows.append(("bp", sbp + rnd.randint(-2, 2), dbp + rnd.randint(-2, 2), None, today - timedelta(days=30 * months), "clinic"))
    for days, g, ctx in ((40, 104, "fasting"), (12, 98, "fasting"), (3, 132, "random")):
        rows.append(("glucose", g + rnd.randint(-3, 3), None, ctx, today - timedelta(days=days), "me"))
    for days, kg in ((60, 79.5), (20, 78.6), (2, 77.9)):
        rows.append(("weight", kg, 165.0, None, today - timedelta(days=days), "me"))
    rows.append(("waist", 91.0, None, None, today - timedelta(days=30), "clinic"))
    for kind, v1, v2, ctx, day, source in rows:
        c.execute("INSERT INTO vitals VALUES (?,?,?,?,?,?,?,?)",
                  (new_id("vt"), resident_id, kind, float(v1), v2, ctx, day.isoformat() + "T08:30:00+03:00", source))
    # Vaccinations: a completed hepatitis B series, COVID-19, Tdap, and last season's influenza.
    given = [("hepb", 1, "2009-03-10"), ("hepb", 2, "2009-04-11"), ("hepb", 3, "2009-09-14"),
             ("covid19", 1, "2021-05-02"), ("covid19", 2, "2021-06-20"), ("covid19", 3, "2022-01-09"),
             ("tdap", 1, "2019-02-17"), ("influenza", 1, "2025-10-12")]
    for code, dose, day in given:
        c.execute("INSERT INTO vaccines VALUES (?,?,?,?,?,?)",
                  (new_id("vx"), resident_id, code, dose, day, rnd.choice(["F-NAS", "H-EAST", "F-YAR"])))
    # One past sick leave.
    start = today - timedelta(days=150 + rnd.randint(0, 20))
    c.execute("INSERT INTO sick_leaves VALUES (?,?,?,?,?,?,?,?)",
              (new_id("sl"), resident_id, "H-CENTRAL", "د. سلطان المطيري", "Dr. Sultan Al-Mutairi",
               start.isoformat(), 2, _ref("SL")))


# ---------- vital signs ----------

def _flag(kind, v1, v2, context, gender):
    if kind == "bp":
        if v1 >= 180 or (v2 or 0) >= 120:
            return "urgent"
        if v1 >= 130 or (v2 or 0) >= 80:
            return "high"
        if v1 >= 120:
            return "borderline"
        return "low" if v1 < 90 or (v2 or 99) < 60 else "normal"
    if kind == "glucose":
        if v1 < 70:
            return "low"
        if context == "fasting":
            return "high" if v1 >= 126 else "borderline" if v1 >= 100 else "normal"
        return "high" if v1 >= 200 else "borderline" if v1 >= 140 else "normal"
    if kind == "weight":
        bmi = _bmi(v1, v2)
        if bmi is None:
            return None
        return "low" if bmi < 18.5 else "normal" if bmi < 25 else "borderline" if bmi < 30 else "high"
    if kind == "waist":
        limit = 88 if gender == "f" else 102
        return "high" if v1 > limit else "borderline" if v1 > limit - 8 else "normal"
    return None


def _bmi(kg, cm):
    return round(kg / (cm / 100) ** 2, 1) if kg and cm else None


def _vital(r, gender):
    out = {"id": r["id"], "kind": r["kind"], "v1": r["v1"], "v2": r["v2"], "context": r["context"],
           "taken_at": r["taken_at"], "source": r["source"], "flag": _flag(r["kind"], r["v1"], r["v2"], r["context"], gender)}
    if r["kind"] == "weight":
        out["bmi"] = _bmi(r["v1"], r["v2"])
    return out


@router.get("/vitals")
def vitals(request: Request, me=Depends(current_patient)):
    rows = request.app.state.db.all("SELECT * FROM vitals WHERE resident_id=? ORDER BY taken_at DESC, id", me["id"])
    items = [_vital(r, me["gender"]) for r in rows]
    latest = {}
    for item in items:
        latest.setdefault(item["kind"], item)
    return {"latest": latest, "history": items[:60]}


class VitalIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["bp", "glucose", "weight", "waist"]
    v1: float = Field(gt=0, le=400)
    v2: float | None = Field(default=None, gt=0, le=250)
    context: Literal["fasting", "random"] | None = None


_LIMITS = {"bp": ((60, 260), (30, 160)), "glucose": ((20, 600), None), "weight": ((25, 300), (100, 230)), "waist": ((40, 200), None)}


@router.post("/vitals")
def add_vital(body: VitalIn, request: Request, me=Depends(current_patient)):
    (lo, hi), second = _LIMITS[body.kind][0], _LIMITS[body.kind][1]
    if not lo <= body.v1 <= hi:
        raise HTTPException(422, "value_out_of_range")
    v2 = body.v2
    if body.kind == "bp":
        if v2 is None or not second[0] <= v2 <= second[1] or v2 >= body.v1:
            raise HTTPException(422, "value_out_of_range")
    elif body.kind == "weight":
        if v2 is None:  # keep the last height
            last = request.app.state.db.one("""SELECT v2 FROM vitals WHERE resident_id=? AND kind='weight' AND v2 IS NOT NULL
                                               ORDER BY taken_at DESC LIMIT 1""", me["id"])
            v2 = last["v2"] if last else None
        if v2 is not None and not second[0] <= v2 <= second[1]:
            raise HTTPException(422, "value_out_of_range")
    else:
        v2 = None
    context = (body.context or "random") if body.kind == "glucose" else None
    row = {"id": new_id("vt"), "kind": body.kind, "v1": body.v1, "v2": v2, "context": context,
           "taken_at": _now(request).isoformat(), "source": "me"}
    with request.app.state.db.tx() as c:
        c.execute("INSERT INTO vitals VALUES (?,?,?,?,?,?,?,?)",
                  (row["id"], me["id"], row["kind"], row["v1"], row["v2"], row["context"], row["taken_at"], "me"))
    return _vital(row, me["gender"])


# ---------- vaccinations ----------

def _months(a: date, b: date) -> int:
    return (b.year - a.year) * 12 + b.month - a.month


@router.get("/vaccines")
def vaccines(request: Request, me=Depends(current_patient)):
    db, today = request.app.state.db, _now(request).date()
    given = db.all("SELECT * FROM vaccines WHERE resident_id=? ORDER BY given_at DESC", me["id"])
    record = [{"code": g["code"], "name_ar": VACCINES[g["code"]][0], "name_en": VACCINES[g["code"]][1], "dose": g["dose"],
               "given_at": g["given_at"], "place_ar": catalog.facility(g["facility_id"])["name_ar"],
               "place_en": catalog.facility(g["facility_id"])["name_en"]} for g in given if g["code"] in VACCINES]
    due = []
    for code, (ar, en, doses, every) in VACCINES.items():
        mine = [g for g in given if g["code"] == code]
        last = date.fromisoformat(max(g["given_at"] for g in mine)) if mine else None
        if code == "pneumococcal" and me["age_band"] not in ("55-64", "65+"):
            continue  # recommended from 65 (or earlier with a chronic condition: the doctor decides)
        if not mine or (every and _months(last, today) >= every):
            due.append({"code": code, "name_ar": ar, "name_en": en, "last": last.isoformat() if last else None})
    booked = [dict(b) for b in db.all("""SELECT id,code,facility_id,start_local,status,sehhaty_ref FROM vaccine_bookings
                                         WHERE resident_id=? AND status='booked' AND start_local>=? ORDER BY start_local""",
                                      me["id"], _now(request).isoformat())]
    for b in booked:
        b.update(name_ar=VACCINES[b["code"]][0], name_en=VACCINES[b["code"]][1],
                 place_ar=catalog.facility(b["facility_id"])["name_ar"], place_en=catalog.facility(b["facility_id"])["name_en"])
    return {"record": record, "due": due, "booked": booked}


class VaccineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Literal["influenza", "covid19", "tdap", "hepb", "pneumococcal"]


@router.post("/vaccines/book")
def book_vaccine(body: VaccineIn, request: Request, me=Depends(current_patient)):
    """The next free vaccination time at the person's health center (mornings, Sunday to Thursday, 6 per half hour)."""
    now = _now(request)
    fid = catalog.phc_for(me["district"])
    with request.app.state.db.tx() as c:
        existing = c.execute("""SELECT * FROM vaccine_bookings WHERE resident_id=? AND code=? AND status='booked'
                                AND start_local>=?""", (me["id"], body.code, now.isoformat())).fetchone()
        if existing:
            return {"id": existing["id"], "start_local": existing["start_local"], "sehhaty_ref": existing["sehhaty_ref"], "existing": True}
        day = now.date() + timedelta(days=1)
        for _ in range(21):
            if day.weekday() not in (4, 5):  # Friday and Saturday closed
                for minutes in range(8 * 60, 12 * 60, 30):
                    at = datetime(day.year, day.month, day.day, minutes // 60, minutes % 60, tzinfo=now.tzinfo).isoformat()
                    taken = c.execute("""SELECT COUNT(*) AS n FROM vaccine_bookings WHERE facility_id=? AND start_local=?
                                         AND status='booked'""", (fid, at)).fetchone()["n"]
                    if taken < 6:
                        bid, ref = new_id("vb"), _ref("SH")
                        c.execute("INSERT INTO vaccine_bookings VALUES (?,?,?,?,?,?,?)",
                                  (bid, me["id"], body.code, fid, at, "booked", ref))
                        return {"id": bid, "start_local": at, "sehhaty_ref": ref, "existing": False,
                                "place_ar": catalog.facility(fid)["name_ar"], "place_en": catalog.facility(fid)["name_en"]}
            day += timedelta(days=1)
    raise HTTPException(409, "no_vaccine_slot")


@router.post("/vaccines/bookings/{bid}/cancel")
def cancel_vaccine(bid: str, request: Request, me=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        n = c.execute("UPDATE vaccine_bookings SET status='cancelled' WHERE id=? AND resident_id=? AND status='booked'",
                      (bid, me["id"])).rowcount
    if not n:
        raise HTTPException(404, "booking_not_found")
    return {"status": "cancelled"}


# ---------- video consultations ----------

REASONS = {"screening_question": ("سؤال عن الفحص", "A question about my screening"),
           "results": ("مناقشة نتيجة", "Discuss a result"),
           "medicines": ("الأدوية", "My medicines"),
           "general": ("استشارة عامة", "General consultation")}


def _consult(r):
    d = catalog.doctor(r["doctor_id"])
    return {"id": r["id"], "start": r["start_local"], "status": r["status"], "sehhaty_ref": r["sehhaty_ref"],
            "reason": r["reason"], "reason_ar": REASONS[r["reason"]][0], "reason_en": REASONS[r["reason"]][1],
            "doctor": {k: d[k] for k in ("id", "name_ar", "name_en", "specialty_ar", "specialty_en", "gender")}}


@router.get("/consults")
def consults(request: Request, me=Depends(current_patient)):
    """The person's video consultations and the next free times with the doctors of their health center."""
    db, now = request.app.state.db, _now(request)
    mine = [_consult(r) for r in db.all("SELECT * FROM consults WHERE resident_id=? ORDER BY start_local DESC", me["id"])]
    upcoming = [x for x in mine if x["status"] == "booked" and x["start"] >= (now - timedelta(minutes=30)).isoformat()]
    past = [x for x in mine if x not in upcoming and x["status"] != "cancelled"]
    taken = {(r["doctor_id"], r["start_local"]) for r in db.all(
        "SELECT doctor_id,start_local FROM consults WHERE status='booked' AND start_local>=?", now.isoformat())}
    doctors = []
    for did in catalog.doctors_at(catalog.phc_for(me["district"])):
        d = catalog.doctor(did)
        times, day = [], now.date()
        while len(times) < 6 and day <= now.date() + timedelta(days=7):
            if day.weekday() not in (4,):  # no video clinic on Friday
                for hour in (16, 17, 18, 19, 20):
                    at = datetime(day.year, day.month, day.day, hour, 0, tzinfo=now.tzinfo)
                    if at > now + timedelta(minutes=30) and (did, at.isoformat()) not in taken and len(times) < 6:
                        times.append(at.isoformat())
            day += timedelta(days=1)
        doctors.append({**{k: d[k] for k in ("id", "name_ar", "name_en", "specialty_ar", "specialty_en", "gender")}, "times": times})
    return {"upcoming": upcoming, "past": past, "doctors": doctors,
            "reasons": [{"code": k, "ar": v[0], "en": v[1]} for k, v in REASONS.items()], "free": True}


class ConsultIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    doctor_id: str = Field(min_length=2, max_length=8)
    start: str = Field(min_length=16, max_length=40)
    reason: Literal["screening_question", "results", "medicines", "general"]


@router.post("/consults")
def book_consult(body: ConsultIn, request: Request, me=Depends(current_patient)):
    now = _now(request)
    if body.doctor_id not in catalog.doctors_at(catalog.phc_for(me["district"])):
        raise HTTPException(404, "doctor_not_found")
    try:
        at = datetime.fromisoformat(body.start)
    except ValueError:
        raise HTTPException(422, "bad_time")
    if at.tzinfo is None or at <= now + timedelta(minutes=30) or at > now + timedelta(days=8) or at.minute or at.hour not in range(16, 21):
        raise HTTPException(409, "time_not_available")
    start = at.astimezone(now.tzinfo).isoformat()
    with request.app.state.db.tx() as c:
        if c.execute("SELECT 1 FROM consults WHERE resident_id=? AND status='booked' AND start_local>=?",
                     (me["id"], now.isoformat())).fetchone():
            raise HTTPException(409, "already_booked")
        if c.execute("SELECT 1 FROM consults WHERE doctor_id=? AND start_local=? AND status='booked'",
                     (body.doctor_id, start)).fetchone():
            raise HTTPException(409, "time_not_available")
        cid = new_id("cs")
        c.execute("INSERT INTO consults VALUES (?,?,?,?,?,?,?)",
                  (cid, me["id"], body.doctor_id, start, body.reason, "booked", _ref("SH")))
        row = c.execute("SELECT * FROM consults WHERE id=?", (cid,)).fetchone()
    return _consult(row)


@router.post("/consults/{cid}/cancel")
def cancel_consult(cid: str, request: Request, me=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        n = c.execute("UPDATE consults SET status='cancelled' WHERE id=? AND resident_id=? AND status='booked'",
                      (cid, me["id"])).rowcount
    if not n:
        raise HTTPException(404, "consult_not_found")
    return {"status": "cancelled"}


# ---------- sick leaves ----------

@router.get("/leaves")
def leaves(request: Request, me=Depends(current_patient)):
    rows = request.app.state.db.all("SELECT * FROM sick_leaves WHERE resident_id=? ORDER BY start_date DESC", me["id"])
    out = []
    for r in rows:
        f = catalog.facility(r["facility_id"])
        end = date.fromisoformat(r["start_date"]) + timedelta(days=r["days"] - 1)
        out.append({"id": r["id"], "ref": r["ref"], "start": r["start_date"], "end": end.isoformat(), "days": r["days"],
                    "place_ar": f["name_ar"], "place_en": f["name_en"], "doctor_ar": r["doctor_ar"], "doctor_en": r["doctor_en"]})
    return {"leaves": out}
