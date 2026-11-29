"""Acceptance checks for the two judging scenarios and retry, consent and capacity boundaries."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import os
from uuid import uuid4
from urllib.parse import quote, urlencode

import pytest
from fastapi.testclient import TestClient
from app.config import Settings
from app.main import create_app
from app.security import hash_token, secrets_token

ADMIN = {"X-Admin-Key": "test-staff"}
CLINIC = {"X-Clinic-Key": "test-clinic"}
ROOT = "/v2"


@pytest.fixture(params=["sqlite", "postgres"] if os.environ.get("AOUN_TEST_POSTGRES_URL") else ["sqlite"])
def database_path(request, tmp_path):
    if request.param == "sqlite":
        yield str(tmp_path / "care.db")
        return
    import psycopg
    from psycopg import sql

    url = os.environ["AOUN_TEST_POSTGRES_URL"]
    schema = "aoun_test_" + uuid4().hex
    with psycopg.connect(url, autocommit=True) as control:
        control.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            separator = "&" if "?" in url else "?"
            yield url + separator + urlencode({"options": "-c search_path=" + schema}, quote_via=quote)
        finally:
            control.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


@pytest.fixture
def service(database_path):
    settings = Settings(tool_key="test-tool", admin_key=ADMIN["X-Admin-Key"], webhook_secret="test-hook",
                        phone_enc_key="testing-key-"*4, db_path=database_path, elevenlabs_api_key="",
                        phone_number_id="", agent_rafeed="", agent_rufaida="", token_ttl_minutes=60,
                        demo_now="2026-11-29T09:00:00+03:00", demo_mode=True, clinic_key=CLINIC["X-Clinic-Key"])
    app = create_app(settings)
    yield TestClient(app)
    app.state.db.close()


def ok(resp):
    assert resp.status_code == 200, resp.text
    return resp.json()


def patient(c, number=1042):
    if number == 1042:
        token = ok(c.post(ROOT+"/demo/1042", headers=ADMIN))["token"]
    else:
        token = secrets_token()
        with c.app.state.db.tx() as db:
            db.execute("INSERT INTO patient_tokens VALUES (?,?,?)", (hash_token(token), f"R{number}", "test"))
    return {"Authorization": "Bearer "+token}


def offer(c, user, **prefs):
    result = ok(c.post(ROOT+"/patient/options", headers=user,
                json={"barrier": "work_hours", "evening": True, "ride": True, **prefs}))
    assert all("T18:" in o["start"] or 16 <= int(o["start"][11:13]) < 22 for o in result["options"])
    return result["options"][0]


def book(c, user, choice, accepted=True):
    return c.post(ROOT+"/patient/confirm", headers=user, json={"offer_id": choice["offer_id"], "accepted": accepted})


def event(c, bid, outcome, key):
    return c.post(ROOT+"/clinic/events", headers=CLINIC, json={"booking_id": bid, "outcome": outcome, "event_id": key})


def district(c):
    return next(d for d in ok(c.get(ROOT+"/ministry/districts", headers=ADMIN))["districts"] if d["district"] == "Al-Yarmouk")


def propose(c, **limits):
    return c.post(ROOT+"/ministry/districts/Al-Yarmouk/proposals", headers=ADMIN, json=limits)


def test_patient_from_referral_to_verified_completion(service):
    c = service
    h = patient(c)
    assert ok(c.post(ROOT+"/operations/cases/C1042/review", headers=ADMIN))["decision"] == "eligible"
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    assert ok(c.get(ROOT+"/patient/inbox", headers=h))["messages"][0]["kind"] == "screening_invitation"
    choice = offer(c, h, remember=True)
    assert book(c, h, choice, False).status_code == 409
    booking = ok(book(c, h, choice))
    assert ok(book(c, h, choice)) == booking
    old_app = ok(c.get("/patient/plan", headers=h))
    assert old_app["slot"]["id"] == choice["slot_id"] and old_app["ride"]["mode"] == "car"
    assert old_app["sehhaty_ref"] == booking["sehhaty_ref"]
    assert old_app["attended_slot_at"] is None
    assert not ok(event(c, booking["id"], "missed", "demo-missed"))["replayed"]
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    assert "rebooking_invitation" in [r["kind"]
                                      for r in ok(c.get(ROOT+"/patient/inbox", headers=h))["messages"]]
    next_choice = ok(c.post(ROOT+"/patient/options", headers=h))["options"][0]
    assert next_choice["slot_id"] != choice["slot_id"] and next_choice["ride"]
    new_booking = ok(book(c, h, next_choice))
    booked_time = ok(c.get("/patient/plan", headers=h))["slot"]["iso"]
    result = ok(event(c, new_booking["id"], "completed", "demo-complete"))
    assert result["outcome"] == "completed"
    assert ok(event(c, new_booking["id"], "completed", "demo-complete"))["replayed"]
    assert event(c, new_booking["id"], "missed", "demo-complete").status_code == 409
    completed = ok(c.get("/patient/plan", headers=h))
    assert completed["case_status"] == "completed" and completed["attended_slot_at"] == booked_time
    assert completed["result_ids"] == []
    assert district(c)["completed"] == 1
    decisions = ok(c.get(ROOT+"/operations/trace/C1042", headers=ADMIN))["decisions"]
    assert {d["agent"] for d in decisions} >= {"eligibility", "behavioral", "resource", "follow_up"}


def test_campaign_approval_and_capacity(service):
    c = service
    state = district(c)
    assert (state["overdue"], state["available_slots"], state["gap"]) == (780, 360, 420)
    assert propose(c, budget_sar=0).status_code == 409
    assert propose(c, max_travel_minutes=3).status_code == 409
    plan = ok(propose(c))
    assert ok(propose(c))["id"] == plan["id"]
    assert {option["kind"] for option in plan["alternatives"]} == {"mobile_clinic","community_center","extended_hours","workplace","transport_program"}
    assert plan["alternatives"][0]["kind"] == "mobile_clinic"
    assert district(c)["available_slots"] == 360
    path = ROOT+"/ministry/campaigns/"+plan["id"]+"/approval"
    choice = {"kind": "mobile_clinic"}
    assert c.post(path, json=choice, headers=patient(c)).status_code == 401
    with ThreadPoolExecutor(2) as pool:
        receipts = list(pool.map(lambda _: ok(c.post(path, headers=ADMIN, json=choice)), range(2)))
    assert receipts[0]["allocated"] == receipts[1]["allocated"]
    assert receipts[0]["allocated"]["seats"] == 180
    assert district(c)["available_slots"] == 540
    db = c.app.state.db
    assert db.one("SELECT COUNT(*) AS n FROM outreach WHERE campaign_id=?", plan["id"])["n"] == 180
    assert db.one("SELECT COUNT(*) AS n FROM bookings")["n"] == 0
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    report = ok(c.get(ROOT+"/ministry/campaigns/"+plan["id"], headers=ADMIN))
    assert report["delivered_invitations"] > 0 and report["bookings"]["attended"] == 0
    pilot = patient(c)
    booking = ok(book(c, pilot, offer(c, pilot)))
    ok(event(c, booking["id"], "completed", "campaign-result"))
    assert ok(c.get(ROOT+"/ministry/campaigns/"+plan["id"], headers=ADMIN))["bookings"]["attended"] == 1


def test_optout_private_memory_and_roles(service):
    c = service
    h = patient(c)
    other = patient(c, 1043)
    ch = offer(c, h)
    db = c.app.state.db
    assert db.one("SELECT * FROM behavior_memory WHERE case_id='C1042'") is None
    assert book(c, other, ch).status_code == 404
    offer(c, h, remember=True)
    assert db.one("SELECT * FROM behavior_memory WHERE case_id='C1042'")
    ok(c.delete(ROOT+"/patient/memory", headers=h))
    assert not db.one("SELECT * FROM behavior_memory WHERE case_id='C1042'")
    ok(c.post(ROOT+"/operations/cases/C1042/review", headers=ADMIN))
    ok(c.patch("/patient/calls", headers=h, json={"on": False}))
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    assert not ok(c.get(ROOT+"/patient/inbox", headers=h))["messages"]
    assert ok(c.post(ROOT+"/operations/cases/C1042/review", headers=ADMIN))["decision"] == "contact_declined"
    assert c.post(ROOT+"/clinic/events", headers=ADMIN,
                  json={"event_id": "id-1", "booking_id": "bk-1", "outcome": "completed"}).status_code == 401
    assert c.get(ROOT+"/operations/trace/C1042", headers=h).status_code == 401
    assert c.get(ROOT+"/patient/inbox", headers=ADMIN).status_code == 401
    assert c.get(ROOT+"/ministry/districts", headers=h).status_code == 401
    summaries = ok(c.get(ROOT+"/ministry/districts", headers=ADMIN))["districts"]
    assert any(set(r) == {"district", "suppressed"} for r in summaries)
    assert all(v >= 50 for r in summaries for v in r.get("barriers", {}).values())


def test_two_patients_compete_for_one_slot(service):
    c = service
    users = [patient(c, 1042), patient(c, 1043)]
    choices = [offer(c, h) for h in users]
    sid = choices[0]["slot_id"]
    assert choices[1]["slot_id"] == sid
    with c.app.state.db.tx() as db:
        db.execute("UPDATE slots SET remaining=1 WHERE id=?", (sid,))
    peer = create_app(c.app.state.settings)
    try:
        clients = [c, TestClient(peer)]
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda i: book(clients[i], users[i], choices[i]).status_code, range(2)))
    finally:
        peer.state.db.close()
    assert sorted(results) == [200, 409]
    assert c.app.state.db.one("SELECT remaining FROM slots WHERE id=?", sid)["remaining"] == 0


def test_restart_replay_and_stale_offer(service):
    c = service
    h = patient(c)
    first = offer(c, h)
    with c.app.state.db.tx() as db:
        db.execute("UPDATE care_offers SET expires_at=? WHERE id=?", ("2026-11-28", first["offer_id"]))
    assert book(c, h, first).status_code == 409
    ch = offer(c, h)
    booking = ok(book(c, h, ch))
    restored = create_app(c.app.state.settings)
    try:
        reopened = TestClient(restored)
        assert ok(book(reopened, h, ch)) == booking
        assert ok(reopened.get("/patient/plan", headers=h))["confirmed"]
        assert restored.state.db.one("SELECT COUNT(*) AS n FROM screening_program")["n"] == 1200
    finally:
        restored.state.db.close()


def test_worker_discovers_gap_and_adapts_after_misses(service):
    c = service
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    plan = next(p for p in ok(c.get(ROOT+"/ministry/campaigns", headers=ADMIN))
                ["campaigns"] if p["district"] == "Al-Yarmouk")
    ok(c.post(ROOT+"/ministry/campaigns/"+plan["id"]+"/approval",
       headers=ADMIN, json={"kind": "mobile_clinic"}))
    for i in range(1042, 1047):
        h = patient(c, i)
        bid = ok(book(c, h, offer(c, h)))["id"]
        ok(event(c, bid, "missed", f"miss-{i}"))
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    m = ok(c.get(ROOT+"/ministry/campaigns/"+plan["id"], headers=ADMIN))
    assert m["next_action"] == "review_barriers_and_replan" and m["follow_up_proposal"]
    next_id = m["follow_up_proposal"]
    assert ok(c.get(ROOT+"/ministry/campaigns/"+next_id, headers=ADMIN))["status"] == "proposed"


def test_worker_lifespan_and_reminder(service):
    c = service
    h = patient(c)
    bid = ok(book(c, h, offer(c, h)))["id"]
    next_settings = replace(c.app.state.settings, demo_now="2026-11-30T08:30:00+03:00")
    from time import monotonic, sleep
    with TestClient(create_app(next_settings)) as app:
        deadline = monotonic()+3
        while monotonic() < deadline:
            messages = ok(app.get(ROOT+"/patient/inbox", headers=h))["messages"]
            if any(m["kind"] == "appointment_reminder" and m["booking_id"] == bid for m in messages):
                break
            sleep(0.02)
        else:
            pytest.fail("Lifespan worker did not deliver a due reminder")


def test_existing_board_and_rufaydah_use_campaign(service):
    c = service
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    board = ok(c.get("/ministry/api/live", headers=ADMIN))
    summary = next(d for d in board["districts"] if d["key"] == "Al-Yarmouk")["screening_program"]
    assert summary["gap"] == 420
    draft = next(iv for iv in board["interventions"] if iv["id"].startswith(
        "camp_") and iv["district"] == "Al-Yarmouk")
    ok(c.post("/ministry/api/interventions/"+draft["id"]+"/approve", headers=ADMIN))
    conv = "voice_for_program_1042"
    tools = {"X-Aoun-Key": "test-tool"}
    ok(c.post("/admin/calls", headers=ADMIN, json={"case_id": "C1042", "conversation_id": conv}))
    solutions = ok(c.post("/tools/get_solutions", headers=tools,
                   json={"conversation_id": conv, "reason": "far"}))
    first = solutions["options"][0]
    assert first["mobile_clinic"]
    booked = ok(c.post("/tools/confirm_booking", headers=tools,
                json={"conversation_id": conv, "choice": first["choice"]}))
    assert booked["status"] == "confirmed"
    ok(event(c, booked["booking_ref"], "completed", "voice-complete"))
    assert district(c)["completed"] == 1


def test_campaign_reserves_resources_only_once_across_districts(service):
    c = service
    yarmouk = ok(propose(c))
    with c.app.state.db.tx() as db:
        db.execute("UPDATE campaign_inventory SET mobile_days=0 WHERE id=1")
    url = ROOT+"/ministry/campaigns/"+yarmouk["id"]+"/approval"
    assert c.post(url, headers=ADMIN, json={"kind": "mobile_clinic"}).status_code == 409
    assert district(c)["available_slots"] == 360
    assert c.app.state.db.one(
        "SELECT COUNT(*) AS n FROM outreach WHERE campaign_id=?", yarmouk["id"])["n"] == 0


def test_synthetic_outbound_call_cannot_hold_capacity_or_dial(service):
    response = service.post("/admin/calls", headers=ADMIN, json={"case_id": "C1042", "dry_run": False})
    assert response.status_code == 409
    db = service.app.state.db
    assert db.one("SELECT COUNT(*) AS n FROM call_sessions WHERE case_id='C1042'")["n"] == 0
    assert db.one("SELECT COUNT(*) AS n FROM holds WHERE case_id='C1042'")["n"] == 0
