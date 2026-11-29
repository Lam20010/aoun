"""Exercise new patient, clinic, Ministry and device flows through the FastAPI application."""
import httpx
import pytest

from app.coordination import dialogue, device
from app.coordination.common import clock
from test_coordination import ADMIN, CLINIC, database_path, service, patient, ok, propose, district, book, event


def authorize(c, headers):
    ok(c.put("/v2/patient/intelligence-permissions", headers=headers,
             json={"allow_history": True, "allow_learning": True, "allow_model": True}))


@pytest.fixture
def provider(monkeypatch):
    # Replace only the transport. Production schema validation and tool dispatch still run.
    request_log = []
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-only")
    monkeypatch.setenv("AOUN_REASONING_MODEL", "test-model")
    original = dialogue.interpret

    def post(url, **kwargs):
        text = kwargs["json"]["messages"][0]["content"]
        request_log.append(text)
        tool = {"أبي أكلم ممرضة": "offer_callback", "ما أبي الفحص": "review_refusal",
                "وش الفحص؟": "explain_screening"}.get(text, "search_slots")
        fields = {"barrier": "transport" if tool == "search_slots" else "none",
                  "ride": tool == "search_slots", "step_free": False, "evening": True}
        return httpx.Response(200, request=httpx.Request("POST", url), json={"content": [{"type": "tool_use", "name": tool, "input": fields}]})
    monkeypatch.setattr(dialogue, "interpret", lambda text, **ctx: original(text, http=post, **ctx))
    return request_log


def test_arabic_turn_uses_real_offers_and_explicit_consent(service, provider):
    c = service
    h = patient(c)
    body = {"utterance": "أقدر بعد الدوام وأحتاج توصيل",
            "allow_model_processing": True, "remember_preferences": True}
    url = "/v2/patient/referrals/C1042/turn"
    assert c.post(url, headers=h, json=body).status_code == 403
    authorize(c, h)
    assert c.post(url, headers=patient(c, 1043), json=body).status_code == 404
    assert c.post(url, headers=h, json={**body, "allow_model_processing": False}).status_code == 403
    assert provider == []
    result = ok(c.post(url, headers=h, json=body))
    choice = result["options"][0]
    assert choice["ride"] and int(choice["start"][11:13]) >= 16
    assert c.app.state.db.one("SELECT 1 FROM bookings WHERE case_id='C1042'") is None
    assert book(c, h, choice, False).status_code == 409
    booking = ok(book(c, h, choice))
    ok(event(c, booking["id"], "completed", "arabic-turn-complete"))
    assert district(c)["completed"] == 1
    with c.app.state.db.tx() as db:
        from app.coordination.personalization import attendance_patterns
        assert max(attendance_patterns(db, "R1042").values()) > 0.5
    ok(c.delete("/v2/patient/memory", headers=h))
    assert ok(c.get("/v2/patient/intelligence-permissions", headers=h))["allow_learning"] is False
    assert provider == [body["utterance"]]
    assert all(body["utterance"] not in str(row)
               for row in ok(c.get("/v2/operations/trace/C1042", headers=ADMIN))["decisions"])


def test_staff_handover_refusal_and_screening_information(service, provider):
    c = service
    h = patient(c)
    authorize(c, h)
    url = "/v2/patient/referrals/C1042/"

    def turn(message):
        return ok(c.post(url+"turn", headers=h, json={"utterance": message, "allow_model_processing": True}))
    assert turn("وش الفحص؟")["screening"]["en"] == "Diabetes (HbA1c)"
    assert turn("أبي أكلم ممرضة")["action"] == "offer_callback"
    assert ok(c.get("/v2/clinic/handovers", headers=CLINIC))["pending"] == []
    assert c.post(url+"callback", headers=h, json={"confirmed": False}).status_code == 422
    body = {"confirmed": True}
    task = ok(c.post(url+"callback", headers=h, json=body))["task_id"]
    assert ok(c.post(url+"callback", headers=h, json=body))["task_id"] == task
    assert c.get("/v2/clinic/handovers", headers=h).status_code == 401
    assert ok(c.get("/v2/clinic/handovers", headers=CLINIC))["pending"][0]["id"] == task
    for _ in range(2):
        assert ok(c.post(f"/v2/clinic/handovers/{task}/resolve", headers=CLINIC))["status"] == "done"
    assert turn("ما أبي الفحص")["action"] == "review_refusal"
    assert c.app.state.db.one("SELECT status FROM cases WHERE id='C1042'")["status"] == "open"
    assert ok(c.post(url+"decline", headers=h, json=body))["status"] == "closed"
    assert ok(c.get("/patient/me", headers=h))["calls_ok"]


def test_barriers_trigger_transport_then_booking_and_cancellation(service, provider):
    c = service
    h = patient(c)
    db = c.app.state.db
    with db.tx() as conn:
        # One more resident can move this barrier from suppressed to visible in a district of 900.
        conn.execute("""UPDATE behavior_memory SET barrier='other' WHERE barrier='transport' AND case_id IN
                        (SELECT sc.id FROM cases sc JOIN residents r ON r.id=sc.resident_id WHERE r.district='Al-Yarmouk')
                        AND case_id NOT IN (SELECT m.case_id FROM behavior_memory m JOIN cases sc ON sc.id=m.case_id
                          JOIN residents r ON r.id=sc.resident_id WHERE r.district='Al-Yarmouk' AND m.barrier='transport'
                          AND sc.due=1 AND r.contact_permission=1 ORDER BY m.case_id LIMIT 49)""")
    assert "transport" not in district(c)["barriers"]
    authorize(c, h)
    body = {"utterance": "أحتاج توصيل", "allow_model_processing": True, "remember_preferences": True}
    url = "/v2/patient/referrals/C1042/turn"
    ok(c.post(url, headers=h, json=body))
    assert district(c)["barriers"]["transport"] == 50
    plan = ok(propose(c))
    active = ok(c.post("/ministry/api/interventions/" +
                plan["id"]+"/approve", headers=ADMIN, json={"kind": "transport_program"}))
    assert any(iv["id"] == plan["id"] and iv["slots"] == 0 for iv in active["interventions"])
    assert district(c)["available_slots"] == 360
    invited = db.all("""SELECT m.barrier FROM outreach o JOIN behavior_memory m ON m.case_id=o.case_id
                        WHERE o.campaign_id=?""", plan["id"])
    assert len(invited) == 50 and all(r["barrier"] == "transport" for r in invited)
    before = db.one("SELECT SUM(remaining) AS n FROM ride_grants WHERE campaign_id=?", plan["id"])["n"]
    choice = ok(c.post(url, headers=h, json=body))["options"][0]
    booking = ok(book(c, h, choice))
    assert db.one("SELECT campaign_id FROM ride_usage WHERE booking_id=?",
                  booking["id"])["campaign_id"] == plan["id"]
    report = ok(c.get("/v2/ministry/campaigns/"+plan["id"], headers=ADMIN))
    assert report["bookings"]["confirmed"] == 1
    ok(c.post("/patient/cancel", headers=h))
    assert ok(c.get("/v2/ministry/campaigns/"+plan["id"], headers=ADMIN))["bookings"]["cancelled"] == 1
    assert db.one("SELECT SUM(remaining) AS n FROM ride_grants WHERE campaign_id=?", plan["id"])["n"] == before
    assert district(c)["available_slots"] == 360


@pytest.mark.parametrize("district_name,kind", [("Al-Yarmouk", "workplace"), ("Al-Naseem", "residential_compound"), ("Qurtubah", "university")])
def test_partner_allocation_is_bookable_once(service, district_name, kind):
    c = service
    # This district has spare baseline slots. Remove a few synthetic slots to introduce a capacity gap.
    if district_name != "Al-Yarmouk":
        with c.app.state.db.tx() as db:
            db.execute("UPDATE slots SET remaining=0 WHERE district=? AND id LIKE ?", (district_name, "pilot-%"))
    url = "/v2/ministry/districts/"+district_name+"/proposals"
    plan = ok(c.post(url, headers=ADMIN, json={}))
    choice = next(item for item in plan["alternatives"] if item["kind"] == kind)
    for _ in range(2):
        ok(c.post("/v2/ministry/campaigns/"+plan["id"]+"/approval", headers=ADMIN, json={"kind": kind}))
    capacity = c.app.state.db.one("""SELECT SUM(s.remaining) AS n FROM slots s JOIN program_slots p ON s.id=p.slot_id
                                    WHERE p.campaign_id=?""", plan["id"])
    assert capacity["n"] == choice["seats"]


def test_bound_voice_turn_can_book_through_existing_webhook(service, provider):
    c = service
    h = patient(c)
    authorize(c, h)
    conversation = "live_turn_contract"
    ok(c.post("/admin/calls", headers=ADMIN, json={"case_id": "C1042", "conversation_id": conversation}))
    headers = {"X-Aoun-Key": "test-tool"}
    result = ok(c.post("/tools/coordinate_turn", headers=headers,
                json={"utterance": "أحتاج توصيل", "conversation_id": conversation}))
    offer = result["options"][0]
    assert offer["choice"].startswith("of_")
    booked = ok(c.post("/tools/confirm_booking", headers=headers,
                json={"choice": offer["choice"], "conversation_id": conversation}))
    assert booked["status"] == "confirmed"


def test_physical_device_gateway_and_invitation_binding(service, monkeypatch):
    c = service
    db = c.app.state.db
    h = patient(c)
    monkeypatch.setenv("AOUN_DEVICE_ALERTS_ENABLED", "1")
    token = "ExpoPushToken[fictional-1042]"
    ok(c.put("/v2/patient/call-device", headers=h, json={"token": token}))
    assert db.one("SELECT token_enc FROM call_devices")["token_enc"] != token
    ok(c.post("/v2/operations/cases/C1042/review", headers=ADMIN))
    from app.coordination import followup
    now = clock(c.app.state.settings)
    with db.tx() as conn:
        followup.deliver(conn, now)
    payloads = []

    def fake(url, **request):
        payloads.append(request["json"])
        return httpx.Response(200, request=httpx.Request("POST", url), json={"data": {"status": "ok", "id": "fixture-ticket"}})
    for _ in range(2):
        device.dispatch(db, c.app.state.vault, now, http=fake)
    assert len(payloads) == 1 and "1042" not in str(payloads[0]["data"])
    ring = payloads[0]["data"]["invitation"]
    url = "/v2/patient/call-invitations/"+ring
    assert c.get(url, headers=patient(c, 1043)).status_code == 404
    assert ok(c.get(url, headers=h))["case_id"] == "C1042"
    from dataclasses import replace
    c.app.state.settings = replace(c.app.state.settings, demo_mode=False)
    # Keep an eligible referral and a fresh invitation under the actual deployment clock.
    with db.tx() as conn:
        conn.execute("UPDATE cases SET due_date=? WHERE id='C1042'",
                     (clock(c.app.state.settings).date().isoformat(),))
        conn.execute("UPDATE outreach SET delivered_at=? WHERE id=(SELECT outreach_id FROM call_alerts WHERE id=?)",
                     (clock(c.app.state.settings).isoformat(), ring))
    start = {"voice": "f", "lang": "ar"}
    assert c.post(url+"/answer", headers=patient(c, 1043), json=start).status_code == 404
    call = ok(c.post(url+"/answer", headers=h, json=start))["k"]
    assert ok(c.post(url+"/answer", headers=h, json=start))["k"] == call
    session = "/v2/patient/calls/"+call
    for _ in range(2):
        ok(c.post(session+"/bind", headers=h, json={"conversation_id": "incoming_rufaydah"}))
    assert c.post(url+"/answer", headers=h, json=start).status_code == 409
    assert c.post(session+"/bind", headers=h, json={"conversation_id": "different_call"}).status_code == 409
    assert c.get(session+"/plan", headers=patient(c, 1043)).status_code == 404
    tool = {"X-Aoun-Key": "test-tool"}
    ok(c.post("/tools/send_location_link", headers=tool, json={"conversation_id": "incoming_rufaydah"}))
    assert ok(c.get(session+"/status", headers=h))["location"] == "asked"
    ok(c.post(session+"/location", headers=h, json={"allow": False}))
    assert ok(c.get(session+"/status", headers=h))["location"] == "refused"
    assert ok(c.get(session+"/plan", headers=h))["language"] == "ar"
    assert db.one("SELECT COUNT(*) AS n FROM call_sessions WHERE case_id='C1042'")["n"] == 1
    ok(c.patch("/patient/calls", headers=h, json={"on": False}))
    assert not ok(c.get("/v2/patient/call-device", headers=h))["registered"]


def test_campaign_keeps_verified_recovery_at_another_facility(service):
    c = service
    h = patient(c)
    authorize(c, h)
    draft = ok(propose(c))
    path = "/v2/ministry/campaigns/" + draft["id"]
    ok(c.post(path + "/approval", headers=ADMIN, json={"kind": "mobile_clinic"}))
    payload = {"barrier": "work_hours", "evening": True, "ride": True, "remember": True}
    first = ok(c.post("/v2/patient/options", headers=h, json=payload))["options"][0]
    assert first["slot_id"].startswith(draft["id"])
    missed = ok(book(c, h, first))
    ok(event(c, missed["id"], "missed", "recovery-campus-miss"))
    ok(c.post("/v2/operations/tick", headers=ADMIN))
    second = ok(c.post("/v2/patient/options", headers=h))["options"][0]
    assert not second["slot_id"].startswith(draft["id"])
    recovered = ok(book(c, h, second))
    ok(event(c, recovered["id"], "completed", "recovery-campus-attended"))
    metrics = ok(c.get(path, headers=ADMIN))["bookings"]
    assert metrics["attended"] == metrics["missed"] == 1
