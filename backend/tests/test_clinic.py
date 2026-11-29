"""The clinic side in the doctor portal: attendance drives the follow-up agent, nurse callbacks, referral priority."""
from dataclasses import replace
from datetime import datetime, timedelta

from tests.test_coordination import ADMIN, ROOT, ok, patient, service, database_path  # noqa: F401

NASEEM_RESIDENT = 2081  # a due, contactable resident of Al-Naseem in the synthetic cohort


def doctor(c, did=None):
    if did is None:
        token = ok(c.post("/doctor/api/demo-login"))["token"]  # D03 at the Al-Naseem health center
    else:
        token = ok(c.post("/doctor/api/login", json={"doctor_id": did, "password": "aoun-demo-2026"}))["token"]
    return {"Authorization": "Bearer " + token}


def at(c, when):
    c.app.state.settings = replace(c.app.state.settings, demo_now=when.isoformat())
    c.app.state.orchestrator.settings = c.app.state.settings


def booked(c):
    me = patient(c, NASEEM_RESIDENT)
    offer = ok(c.post(ROOT+"/patient/options", headers=me, json={"barrier": "work_hours", "evening": True}))["options"][0]
    booking = ok(c.post(ROOT+"/patient/confirm", headers=me, json={"offer_id": offer["offer_id"], "accepted": True}))
    return me, offer, booking


def test_clinic_reports_a_miss_and_the_person_is_invited_again(service):
    c = service
    me, offer, booking = booked(c)
    staff = doctor(c)
    visits = ok(c.get("/doctor/api/clinic/visits", headers=staff))["visits"]
    row = next(v for v in visits if v["booking_id"] == booking["id"])
    assert row["status"] == "confirmed" and not row["reportable"]
    assert row["alias"].endswith(str(NASEEM_RESIDENT)[-4:]) and "phone" not in row
    # Not before the visit.
    early = c.post(f"/doctor/api/clinic/visits/{booking['id']}/outcome", headers=staff, json={"outcome": "missed"})
    assert early.status_code == 409
    at(c, datetime.fromisoformat(offer["start"]) + timedelta(minutes=40))
    row = next(v for v in ok(c.get("/doctor/api/clinic/visits", headers=staff))["visits"] if v["booking_id"] == booking["id"])
    assert row["reportable"]
    assert ok(c.post(f"/doctor/api/clinic/visits/{booking['id']}/outcome", headers=staff, json={"outcome": "missed"}))["replayed"] is False
    # The follow-up agent invites the person to choose again, straight away.
    assert ok(c.get(ROOT+"/patient/journey", headers=me))["stage"] == "missed"
    inbox = ok(c.get(ROOT+"/patient/inbox", headers=me))["messages"]
    assert any(m["kind"] == "rebooking_invitation" for m in inbox)
    # Reporting twice is harmless.
    assert ok(c.post(f"/doctor/api/clinic/visits/{booking['id']}/outcome", headers=staff, json={"outcome": "missed"}))["replayed"]
    # The person books again (never the missed slot) and the clinic confirms attendance.
    again = ok(c.post(ROOT+"/patient/options", headers=me))["options"]
    assert all(o["slot_id"] != offer["slot_id"] for o in again)
    second = ok(c.post(ROOT+"/patient/confirm", headers=me, json={"offer_id": again[0]["offer_id"], "accepted": True}))
    at(c, datetime.fromisoformat(again[0]["start"]) + timedelta(minutes=20))
    ok(c.post(f"/doctor/api/clinic/visits/{second['id']}/outcome", headers=staff, json={"outcome": "completed"}))
    journey = ok(c.get(ROOT+"/patient/journey", headers=me))
    assert journey["stage"] == "completed" and journey["visits"] == {"missed": 1, "attended": 1}
    room = ok(c.get(ROOT+"/ministry/command", headers=ADMIN))
    naseem = next(d for d in room["districts"] if d["district"] == "Al-Naseem")
    assert naseem["completed"] == 1


def test_another_facility_cannot_report(service):
    c = service
    _, offer, booking = booked(c)
    at(c, datetime.fromisoformat(offer["start"]) + timedelta(minutes=40))
    other = doctor(c, "D04")  # Qurtubah
    assert c.post(f"/doctor/api/clinic/visits/{booking['id']}/outcome", headers=other, json={"outcome": "completed"}).status_code == 404
    assert all(v["booking_id"] != booking["id"] for v in ok(c.get("/doctor/api/clinic/visits", headers=other))["visits"])


def test_nurse_callback_queue(service):
    c = service
    me = patient(c, NASEEM_RESIDENT)
    case = ok(c.get(ROOT+"/patient/journey", headers=me))["case_id"]
    ok(c.post(f"{ROOT}/patient/referrals/{case}/callback", headers=me, json={"confirmed": True}))
    staff = doctor(c)
    queue = ok(c.get("/doctor/api/clinic/callbacks", headers=staff))
    assert queue["district_en"] == "Al-Naseem"
    item = next(x for x in queue["callbacks"])
    assert item["phone"].startswith("•") and item["alias"].endswith("#2081") and item["id"].startswith("tk_")
    assert "R2081" not in str(queue)
    assert ok(c.post(f"/doctor/api/clinic/callbacks/{item['id']}", headers=staff, json={"outcome": "no_answer"}))["status"] == "pending"
    assert any(x["id"] == item["id"] for x in ok(c.get("/doctor/api/clinic/callbacks", headers=staff))["callbacks"])
    assert ok(c.post(f"/doctor/api/clinic/callbacks/{item['id']}", headers=staff, json={"outcome": "reached"}))["status"] == "done"
    assert all(x["id"] != item["id"] for x in ok(c.get("/doctor/api/clinic/callbacks", headers=staff))["callbacks"])
    # Another district's staff cannot close it or see it.
    other = doctor(c, "D04")
    assert c.post(f"/doctor/api/clinic/callbacks/{item['id']}", headers=other, json={"outcome": "reached"}).status_code == 404


def test_doctor_sets_priority_for_own_patient(service):
    c = service
    _, _, booking = booked(c)
    staff = doctor(c)
    row = next(v for v in ok(c.get("/doctor/api/clinic/visits", headers=staff))["visits"] if v["booking_id"] == booking["id"])
    owner = doctor(c, "D01") if not row["mine"] else staff
    ok(c.put(f"{ROOT}/doctor/residents/{row['patient']}/referrals/{row['case_id']}/priority", headers=owner, json={"priority": "expedited"}))
    row = next(v for v in ok(c.get("/doctor/api/clinic/visits", headers=owner))["visits"] if v["booking_id"] == booking["id"])
    assert row["priority"] == "expedited" and row["mine"]
