"""Every server route the mobile app calls (from mobile/src/api.ts), as the app calls it, for one demo person."""
from dataclasses import replace
from datetime import datetime, timedelta

from tests.test_coordination import ADMIN, ok, service, database_path  # noqa: F401


def test_every_app_route_works(service, monkeypatch):
    c = service
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")  # the free-text turn uses the labelled offline demo
    me = ok(c.post("/patient/demo", json={"gender": "f", "lang": "ar"}))
    H = {"Authorization": "Bearer " + me["token"]}
    get = lambda path: ok(c.get(path, headers=H))  # noqa: E731

    # The person, the plan and the catalogue
    profile = get("/patient/me")
    case = profile["case_id"]
    assert profile["district"] == "Al-Naseem" and profile["calls_ok"]
    assert get("/patient/catalog") and get("/patient/plan") is not None
    ok(c.patch("/patient/sehhaty-profile", headers=H, json={"profile": "citizen_insured"}))
    ok(c.patch("/patient/language", headers=H, json={"language": "en"}))
    ok(c.patch("/patient/language", headers=H, json={"language": "ar"}))
    ok(c.put("/patient/family-history", headers=H, json={"codes": ["diabetes"]}))
    ok(c.put("/patient/app-state", headers=H, json={"game": {"pts": 3}, "avatar": {}, "helped": 1}))
    assert get("/patient/app-state")["game"]["pts"] == 3

    # Health file: records, medicines, messages, walks, district, access log
    records = get("/patient/records")
    assert records["records"]
    for f in records["files"] + [f for r in records["records"] for f in r.get("files", [])]:
        assert ok(c.get(f"/patient/files/{f['id']}/link", headers=H))["path"].startswith("/f/")
    assert get("/patient/meds")["meds"]
    assert get("/patient/messages")["doctors"] == []  # messaging opens once a doctor is assigned
    assert ok(c.post("/patient/walks", headers=H, json={"minutes": 20}))
    assert get("/patient/walks")
    assert "events" in get("/patient/district") or get("/patient/district")
    assert "entries" in get("/patient/access-log")

    # Sehhaty-style services
    assert get("/patient/vitals")["latest"]
    ok(c.post("/patient/vitals", headers=H, json={"kind": "bp", "v1": 121, "v2": 79}))
    vax = get("/patient/vaccines")
    booked = ok(c.post("/patient/vaccines/book", headers=H, json={"code": vax["due"][0]["code"]}))
    ok(c.post(f"/patient/vaccines/bookings/{booked['id']}/cancel", headers=H))
    consults = get("/patient/consults")
    doc = consults["doctors"][0]
    visit = ok(c.post("/patient/consults", headers=H, json={"doctor_id": doc["id"], "start": doc["times"][0], "reason": "general"}))
    ok(c.post(f"/patient/consults/{visit['id']}/cancel", headers=H))
    assert get("/patient/leaves")["leaves"]

    # عون 2.0: permissions, inbox, journey, memory, a free-text turn, offers, confirmation
    ok(c.put("/v2/patient/intelligence-permissions", headers=H, json={"allow_history": True, "allow_learning": True, "allow_model": True}))
    assert get("/v2/patient/intelligence-permissions")["allow_model"]
    ok(c.post("/v2/operations/tick", headers=ADMIN))
    assert [m["kind"] for m in get("/v2/patient/inbox")["messages"]] == ["screening_invitation"]
    assert get("/v2/patient/journey")["stage"] == "invited"
    turn = ok(c.post(f"/v2/patient/referrals/{case}/turn", headers=H,
                     json={"utterance": "أبي موعد بعد الدوام", "allow_model_processing": True, "remember_preferences": True}))
    assert turn["action"] == "search_slots" and turn["options"]
    assert get("/v2/patient/memory")["saved"]
    offers = ok(c.post("/v2/patient/options", headers=H, json={"barrier": "work_hours", "evening": True, "ride": True, "remember": True}))["options"]
    ok(c.post("/v2/patient/confirm", headers=H, json={"offer_id": offers[0]["offer_id"], "accepted": True}))
    plan = get("/patient/plan")
    assert plan["slot"] and get("/v2/patient/journey")["stage"] == "booked"
    assert get("/patient/messages")["doctors"]
    ok(c.post("/patient/messages", headers=H, json={"body": "متى أصوم قبل الفحص؟"}))
    assert get("/patient/messages")["messages"]
    route = get("/patient/route?to=plan&mode=walking")
    assert route and "/" in ok(c.get("/patient/calendar/link", headers=H))["path"]
    ok(c.post(f"/v2/patient/referrals/{case}/callback", headers=H, json={"confirmed": True}))
    ok(c.delete("/v2/patient/memory", headers=H))
    assert get("/v2/patient/memory") == {"saved": False}

    # Moving the visit through the regular booking screen, then cancelling
    slots = ok(c.get("/patient/slots?days=14&female=false&private=true", headers=H))["slots"]
    ok(c.post("/patient/book", headers=H, json={"slot_id": slots[0]["id"]}))
    ok(c.post("/patient/cancel", headers=H, json={}))

    # Calls: the in-app booking call (the demo session), its location step and plan, and the device state
    call = ok(c.post("/demo/start", json={"voice": "f", "lang": "ar", "p": me["token"]}))
    ok(c.post("/demo/bind", json={"k": call["k"], "conversation_id": "conv_app_test_1"}))
    assert ok(c.get(f"/demo/status?k={call['k']}"))["location"] in ("idle", "asked")
    assert c.post("/demo/location", json={"k": call["k"], "allow": False}).status_code == 409  # only after the agent asks
    for entry in c.app.state.demo_sessions.values():
        entry["location"] = "asked"  # what send_location_link does mid-call
    ok(c.post("/demo/location", json={"k": call["k"], "allow": True, "lat": 24.7, "lon": 46.8}))
    assert ok(c.get(f"/demo/status?k={call['k']}"))["location"] == "allowed"
    assert ok(c.get(f"/demo/plan?k={call['k']}")) is not None
    assert get("/v2/patient/call-device") == {"available": False, "registered": False}
    ok(c.patch("/patient/calls", headers=H, json={"on": False}))
    assert get("/patient/me")["calls_ok"] is False
