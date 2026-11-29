"""The follow-up agent's phone step: who Rufaida/Rafeed call outside the app, when, and how often."""
from dataclasses import replace
from datetime import datetime, timedelta

from tests.test_coordination import ADMIN, ok, service, database_path  # noqa: F401

START = datetime.fromisoformat("2026-11-29T09:00:00+03:00")  # a Sunday


def at(c, when):
    c.app.state.settings = replace(c.app.state.settings, demo_now=when.isoformat())
    c.app.state.orchestrator.settings = c.app.state.settings
    return ok(c.post("/v2/operations/tick", headers=ADMIN))


def calls(c):
    return c.app.state.db.all("""SELECT cs.case_id,cs.created_at,cs.agent,r.contact_permission,
                                 (SELECT COUNT(*) FROM bookings b WHERE b.case_id=cs.case_id AND b.status='confirmed') AS booked
                                 FROM call_sessions cs JOIN cases sc ON sc.id=cs.case_id JOIN residents r ON r.id=sc.resident_id""")


def test_calls_follow_invitations_by_priority_within_hours(service, monkeypatch):
    c = service
    monkeypatch.setenv("AOUN_CALLS_PER_CYCLE", "3")
    assert at(c, START)["calls"] == 0                       # invitations go out first
    assert at(c, START + timedelta(hours=12))["calls"] == 0  # 21:00 is outside calling hours
    first = at(c, START + timedelta(hours=26))               # Monday 11:00, a day after the invitation
    assert first["calls"] == 3
    made = calls(c)
    assert len(made) == 3 and all(m["contact_permission"] == 1 and m["booked"] == 0 for m in made)
    assert at(c, START + timedelta(hours=26, minutes=1))["calls"] == 0  # the next batch waits 10 minutes
    assert at(c, START + timedelta(hours=26, minutes=11))["calls"] == 3
    called = [m["case_id"] for m in calls(c)]
    assert len(called) == len(set(called)) == 6             # nobody is called twice within 3 days
    trace = c.app.state.db.all("SELECT reason FROM agent_trace WHERE action='outbound_call'")
    assert {t["reason"] for t in trace} == {"dry_run"}       # no provider configured, synthetic numbers


def test_no_calls_during_friday_prayer(service, monkeypatch):
    c = service
    at(c, START)
    friday_noon = datetime.fromisoformat("2026-12-04T12:00:00+03:00")
    assert at(c, friday_noon)["calls"] == 0
    assert at(c, friday_noon.replace(hour=15))["calls"] > 0


def test_real_call_is_placed_only_when_switched_on(service, monkeypatch):
    c = service
    from app.coordination import caller
    me = ok(c.post("/patient/demo", json={"gender": "m", "lang": "ar"}))  # a dialable demo number
    monkeypatch.setenv("AOUN_CALLS_PER_CYCLE", "2000")
    placed = []

    class Reply:
        def raise_for_status(self):
            return None

        def json(self):
            return {"conversation_id": "conv_test_123"}

    monkeypatch.setattr(caller.httpx, "post", lambda url, json, headers, timeout: placed.append(json) or Reply())
    c.app.state.settings = replace(c.app.state.settings, elevenlabs_api_key="key", phone_number_id="phone")
    at(c, START)
    at(c, START + timedelta(hours=26))
    assert placed == []                                      # AOUN_OUTBOUND_CALLS is off
    monkeypatch.setenv("AOUN_OUTBOUND_CALLS", "1")
    at(c, START + timedelta(days=4, hours=2))
    assert len(placed) == 1                                  # only the real number; synthetic ones never dial
    call = placed[0]
    assert call["agent_id"] == c.app.state.settings.agent_rafeed and call["to_number"].startswith("+966")
    assert set(call["conversation_initiation_client_data"]["conversation_config_override"]["agent"]) == {"language"}
    session = c.app.state.db.one("SELECT conv_hash FROM call_sessions WHERE case_id=(SELECT id FROM cases WHERE resident_id=?) ORDER BY created_at DESC LIMIT 1", me["patient"])
    assert session["conv_hash"]
