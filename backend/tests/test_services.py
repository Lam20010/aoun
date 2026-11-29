"""Sehhaty-style services: vital signs, vaccinations, video consultations, sick leaves."""
from datetime import datetime

from tests.test_coordination import ok, service, database_path  # noqa: F401


def person(c, gender="f"):
    token = ok(c.post("/patient/demo", json={"gender": gender, "lang": "ar"}))["token"]
    return {"Authorization": "Bearer " + token}


def test_vital_signs_are_read_and_flagged(service):
    c = service
    me = person(c)
    data = ok(c.get("/patient/vitals", headers=me))
    assert set(data["latest"]) == {"bp", "glucose", "weight", "waist"}
    assert data["latest"]["weight"]["bmi"] and data["latest"]["waist"]["flag"] == "high"  # 91 cm, woman
    bp = ok(c.post("/patient/vitals", headers=me, json={"kind": "bp", "v1": 118, "v2": 76}))
    assert bp["flag"] == "normal"
    assert ok(c.post("/patient/vitals", headers=me, json={"kind": "bp", "v1": 186, "v2": 112}))["flag"] == "urgent"
    assert ok(c.post("/patient/vitals", headers=me, json={"kind": "glucose", "v1": 131, "context": "fasting"}))["flag"] == "high"
    assert ok(c.post("/patient/vitals", headers=me, json={"kind": "glucose", "v1": 131}))["context"] == "random"
    weight = ok(c.post("/patient/vitals", headers=me, json={"kind": "weight", "v1": 70}))
    assert weight["v2"] == 165.0 and weight["bmi"] == 25.7 and weight["flag"] == "borderline"  # keeps the last height
    for bad in ({"kind": "bp", "v1": 120}, {"kind": "bp", "v1": 80, "v2": 90}, {"kind": "weight", "v1": 10},
                {"kind": "glucose", "v1": 5}, {"kind": "pulse", "v1": 70}):
        assert c.post("/patient/vitals", headers=me, json=bad).status_code == 422
    assert ok(c.get("/patient/vitals", headers=me))["latest"]["weight"]["v1"] == 70


def test_vaccinations_due_and_booking(service):
    c = service
    me = person(c)
    data = ok(c.get("/patient/vaccines", headers=me))
    due = {d["code"] for d in data["due"]}
    assert due == {"influenza", "covid19"}  # last flu shot 2025-10, COVID 2022; Tdap 2019 and hepatitis B complete
    assert len([r for r in data["record"] if r["code"] == "hepb"]) == 3
    booking = ok(c.post("/patient/vaccines/book", headers=me, json={"code": "influenza"}))
    start = datetime.fromisoformat(booking["start_local"])
    assert start.weekday() not in (4, 5) and 8 <= start.hour < 12 and booking["sehhaty_ref"].startswith("SH-")
    again = ok(c.post("/patient/vaccines/book", headers=me, json={"code": "influenza"}))
    assert again["existing"] and again["id"] == booking["id"]
    assert [b["code"] for b in ok(c.get("/patient/vaccines", headers=me))["booked"]] == ["influenza"]
    other = person(c)
    assert c.post(f"/patient/vaccines/bookings/{booking['id']}/cancel", headers=other).status_code == 404
    ok(c.post(f"/patient/vaccines/bookings/{booking['id']}/cancel", headers=me))
    assert ok(c.get("/patient/vaccines", headers=me))["booked"] == []
    assert c.post("/patient/vaccines/book", headers=me, json={"code": "rabies"}).status_code == 422


def test_video_consultation(service):
    c = service
    me = person(c)
    data = ok(c.get("/patient/consults", headers=me))
    assert data["free"] and data["doctors"] and all(d["times"] for d in data["doctors"])
    doctor = data["doctors"][0]
    first = ok(c.post("/patient/consults", headers=me, json={"doctor_id": doctor["id"], "start": doctor["times"][0], "reason": "results"}))
    assert first["status"] == "booked" and first["doctor"]["id"] == doctor["id"] and first["reason_ar"]
    # One open consultation at a time, and a taken time is not offered or bookable by someone else.
    assert c.post("/patient/consults", headers=me, json={"doctor_id": doctor["id"], "start": doctor["times"][1], "reason": "general"}).status_code == 409
    other = person(c, "m")
    assert c.post("/patient/consults", headers=other, json={"doctor_id": doctor["id"], "start": doctor["times"][0], "reason": "general"}).status_code == 409
    theirs = next(d for d in ok(c.get("/patient/consults", headers=other))["doctors"] if d["id"] == doctor["id"])
    assert doctor["times"][0] not in theirs["times"]
    assert c.post("/patient/consults", headers=me, json={"doctor_id": "D99", "start": doctor["times"][1], "reason": "general"}).status_code == 404
    assert [x["id"] for x in ok(c.get("/patient/consults", headers=me))["upcoming"]] == [first["id"]]
    ok(c.post(f"/patient/consults/{first['id']}/cancel", headers=me))
    assert ok(c.get("/patient/consults", headers=me))["upcoming"] == []


def test_sick_leaves_and_sign_in(service):
    c = service
    me = person(c)
    leave = ok(c.get("/patient/leaves", headers=me))["leaves"][0]
    assert leave["days"] == 2 and leave["ref"].startswith("SL-") and leave["end"] > leave["start"]
    for path in ("/patient/vitals", "/patient/vaccines", "/patient/consults", "/patient/leaves"):
        assert c.get(path).status_code == 401
