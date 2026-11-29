from datetime import datetime, timedelta, timezone
from pathlib import Path
import sqlite3

import httpx
import pytest

from app.coordination import dialogue, impact, personalization, access_campaigns


NOW = datetime(2026, 11, 29, 12, tzinfo=timezone(timedelta(hours=3)))


def test_model_request_contains_only_the_authorized_turn(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "fake-test-key")
    monkeypatch.setenv("AOUN_REASONING_MODEL", "configured-test-model")

    def provider(url, **request):
        body = request["json"]
        assert body["messages"] == [{"role": "user", "content": "أقدر بعد الدوام وأحتاج توصيل"}]
        assert {tool["name"] for tool in body["tools"]} == set(dialogue.TOOLS)
        assert body["tool_choice"]["disable_parallel_tool_use"] is True
        return httpx.Response(200, request=httpx.Request("POST", url), json={"content": [
            {"type": "tool_use", "name": "search_slots", "input": {"barrier": "work_hours", "evening": True,
                                                                   "ride": True, "step_free": False}}]})
    result = dialogue.interpret("أقدر بعد الدوام وأحتاج توصيل", http=provider)
    assert (result.tool, result.barrier, result.ride) == ("search_slots", "work_hours", True)


@pytest.mark.parametrize("payload", [
    {}, {"content": "unauthorized text"}, {"content": [None]},
    {"content": [{"type": "tool_use", "name": "confirm_booking", "input": {}}]},
    {"content": [{"type": "tool_use", "name": "clarify", "input": {
        "barrier": "none", "ride": "yes", "evening": False, "step_free": False}}]},
    {"content": [{"type": "tool_use"}, {"type": "tool_use"}]},
])
def test_malformed_tool_calls_do_not_execute(monkeypatch, payload):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "fake")
    monkeypatch.setenv("AOUN_REASONING_MODEL", "test")

    def provider(url, **request):
        return httpx.Response(200, request=httpx.Request("POST", url), json=payload)
    with pytest.raises(dialogue.ModelUnavailable):
        dialogue.interpret("هل ممكن؟", http=provider)


def test_unconfigured_provider_has_a_distinct_failure(monkeypatch):
    monkeypatch.delenv("AOUN_REASONING_MODEL", raising=False)
    with pytest.raises(dialogue.ModelUnavailable, match="unconfigured"):
        dialogue.interpret("Please call later", http=lambda *a, **k: pytest.fail("unexpected outbound request"))


@pytest.fixture
def c():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        PRAGMA foreign_keys=ON;
        CREATE TABLE residents (id TEXT PRIMARY KEY,district TEXT,age_band TEXT,contact_permission INTEGER);
        CREATE TABLE cases (id TEXT PRIMARY KEY,resident_id TEXT,screening TEXT,due_date TEXT,due INTEGER,status TEXT);
        CREATE TABLE bookings (id TEXT PRIMARY KEY,case_id TEXT,slot_id TEXT,status TEXT);
        CREATE TABLE slots (id TEXT PRIMARY KEY,kind TEXT,start_local TEXT,district TEXT,remaining INTEGER,transport INTEGER);
        CREATE TABLE program_slots (slot_id TEXT PRIMARY KEY,travel_minutes INTEGER DEFAULT 12);
        CREATE TABLE support_requests (booking_id TEXT PRIMARY KEY,kind TEXT,status TEXT);
        CREATE TABLE records (id TEXT PRIMARY KEY,resident_id TEXT,kind TEXT,screening TEXT,flag TEXT,taken_at TEXT);
        CREATE TABLE family_history (resident_id TEXT PRIMARY KEY,codes TEXT);
        CREATE TABLE screening_program (case_id TEXT PRIMARY KEY,enrolled_at TEXT);
        CREATE TABLE outreach (case_id TEXT);
        CREATE TABLE campaigns (id TEXT PRIMARY KEY,district TEXT,status TEXT,approved_at TEXT,decision TEXT);
        CREATE TABLE clinic_receipts (booking_id TEXT,outcome TEXT,received_at TEXT);
    """)
    path = Path(personalization.__file__).with_name("intelligence.sql")
    db.executescript(path.read_text())
    yield db
    db.close()


def resident(c, rid, district="treatment"):
    c.execute("INSERT INTO residents VALUES (?,?,?,?)", (rid, district, "45-54", 1))
    c.execute("INSERT INTO cases VALUES (?,?,?,?,?,?)", (rid, rid, "diabetes", "2026-10-10", 1, "open"))
    c.execute("INSERT INTO screening_program VALUES (?,?)", (rid, (NOW-timedelta(days=45)).isoformat()))


def permit(c, rid, history=0, learn=0):
    c.execute("INSERT INTO care_permissions VALUES (?,?,?,?,?)", (rid, history, learn, 0, NOW.isoformat()))


def test_consent_changes_priority_and_sorting_before_batch_limit(c):
    for i in range(25):
        resident(c, f"r{i:02}")
    rid = "r24"
    c.execute("INSERT INTO family_history VALUES (?,?)", (rid, "diabetes"))
    c.execute("INSERT INTO records VALUES (?,?,?,?,?,?)", ("lab", rid, "lab", "diabetes", "high", "2026-10-01"))
    case = c.execute("SELECT * FROM cases WHERE id=?", (rid,)).fetchone()
    assert personalization.outreach_profile(c, case, NOW)["reasons"] == ["due_referral"]
    assert rid not in [r["id"] for r in personalization.work_queue(c, NOW)]
    permit(c, rid, history=1)
    reasons = personalization.outreach_profile(c, case, NOW)["reasons"]
    assert {"prior_result_flagged_by_source", "recorded_family_history_matches_referral"} <= set(reasons)
    assert personalization.work_queue(c, NOW)[0]["id"] == rid
    c.execute("UPDATE residents SET contact_permission=0 WHERE id=?", (rid,))
    assert rid not in [r["id"] for r in personalization.work_queue(c, NOW)]


def test_learning_uses_observed_outcomes_and_current_permission(c):
    resident(c, "r")
    c.execute("INSERT INTO slots VALUES ('s','center',?,'treatment',10,1)", (NOW.replace(hour=18).isoformat(),))
    c.execute("INSERT INTO bookings VALUES ('prior','r','s','missed')")
    assert personalization.attendance_patterns(c, "r") == {}
    permit(c, "r", learn=1)
    personalization.change_learning_permission(c, "r", False, True)
    assert personalization.attendance_patterns(c, "r") == {}
    c.execute("INSERT INTO bookings VALUES ('new','r','s','confirmed')")
    assert personalization.attendance_patterns(c, "r") == {}
    c.execute("UPDATE bookings SET status='attended' WHERE id='new'")
    c.execute("INSERT INTO support_requests VALUES ('new','car','confirmed')")
    assert personalization.attendance_patterns(c, "r") == {("center", True, True): pytest.approx(2/3)}
    c.execute("UPDATE care_permissions SET allow_learning=0 WHERE resident_id='r'")
    personalization.change_learning_permission(c, "r", True, False)
    assert not c.execute("SELECT 1 FROM prior_bookings_at_consent").fetchone()
    assert personalization.attendance_patterns(c, "r") == {}
    c.execute("UPDATE care_permissions SET allow_learning=1 WHERE resident_id='r'")
    personalization.change_learning_permission(c, "r", False, True)
    assert personalization.attendance_patterns(c, "r") == {}


def test_impact_uses_fixed_cohorts_and_unique_clinic_confirmations(c):
    for district in ("treatment", "comparison"):
        for i in range(60):
            rid = f"{district}-{i}"
            resident(c, rid, district)
            c.execute("INSERT INTO bookings VALUES (?,?,?,?)", (rid, rid, None, "confirmed"))
    c.execute("INSERT INTO campaigns VALUES ('campaign','treatment','active',?,?)", (NOW.isoformat(), '{}'))

    def receipts(district, n, when, offset=0):
        c.executemany("INSERT INTO clinic_receipts VALUES (?,'completed',?)",
                      [(f"{district}-{i+offset}", when.isoformat()) for i in range(n)])
    for district in ("treatment", "comparison"):
        receipts(district, 10, NOW-timedelta(days=1))
    impact.freeze(c, "campaign", "treatment", NOW, 7)
    assert impact.report(c, "campaign", NOW)["status"] == "observing"
    receipts("treatment", 20, NOW+timedelta(days=1), 10)
    receipts("treatment", 20, NOW+timedelta(days=2), 10)
    receipts("comparison", 10, NOW+timedelta(days=1), 10)
    receipts("treatment", 10, NOW+timedelta(days=1))  # replayed pre-period receipts
    result = impact.report(c, "campaign", NOW+timedelta(days=8))
    assert result["status"] == "estimated"
    assert result["change_percentage_points"] == pytest.approx(16.67)
    c.execute("INSERT INTO campaigns VALUES ('other','comparison','active',?,?)",
              ((NOW+timedelta(days=2)).isoformat(), '{"selected":{"days":2}}'))
    assert impact.report(c, "campaign", NOW+timedelta(days=8))["status"] == "comparison_exposed"


def test_transport_funds_existing_slots_and_releases_cancelled_rides_once(c):
    c.execute("INSERT INTO campaigns VALUES ('ca','treatment','active',?,?)", (NOW.isoformat(), '{}'))
    c.execute("INSERT INTO ride_inventory VALUES ('treatment',8)")
    c.execute("INSERT INTO slots VALUES ('s','center',?,'treatment',3,1)", ((NOW+timedelta(days=1)).isoformat(),))
    c.execute("INSERT INTO program_slots (slot_id) VALUES ('s')")
    state = {"district": "treatment", "barriers": {"transport": 8}, "gap": 0, "contactable": 10}
    limits = {"days": 2, "max_travel_minutes": 25}
    choice, = access_campaigns.alternatives(c, state, limits, 600, 2, NOW)
    assert choice["seats"] == 3 and choice["additional_clinical_places"] == 0
    access_campaigns.allocate(c, choice, "treatment", "ca", NOW)
    assert c.execute("SELECT remaining FROM slots WHERE id='s'").fetchone()[0] == 3
    c.execute("INSERT INTO bookings VALUES ('b','r','s','confirmed')")
    for _ in range(2):
        access_campaigns.claim_ride(c, "b", "s")
    assert c.execute("SELECT remaining FROM ride_grants").fetchone()[0] == 2
    for _ in range(2):
        access_campaigns.release_ride(c, "b")
    assert c.execute("SELECT remaining FROM ride_grants").fetchone()[0] == 3


@pytest.mark.parametrize("text,action,ride", [
    ("أقدر بعد الدوام وأحتاج توصيل", "search_slots", True),
    ("I can come after work without a ride", "search_slots", False),
    ("ما أقدر بعد الدوام", "clarify", False),
    ("أبي أكلم ممرضة", "offer_callback", False),
    ("ما أبي الفحص", "review_refusal", False),
    ("something unclear", "clarify", False),
])
def test_offline_demo_understands_or_asks(text, action, ride):
    from app.coordination import demo_dialogue
    result = demo_dialogue.interpret(text)
    assert (result.tool, result.ride) == (action, ride)
