"""The Ministry coordination room, the demo campaign simulation, and the patient's journey and inbox."""
import json
from dataclasses import replace
from datetime import datetime, timedelta

from tests.test_coordination import ADMIN, CLINIC, ROOT, ok, patient, service, database_path  # noqa: F401


def campaign_for(c, district="Al-Yarmouk"):
    room = ok(c.post(ROOT+"/ministry/command/tick", headers=ADMIN))
    return room, next(x for x in room["campaigns"] if x["district"] == district and x["status"] == "proposed")


def test_room_shows_every_agent_without_people(service):
    c = service
    room, draft = campaign_for(c)
    keys = [a["key"] for a in room["agents"]]
    assert keys == ["orchestrator", "eligibility", "behavioral", "city_intelligence", "resource", "follow_up"]
    assert room["last_cycle"]["at"] == "2026-11-29T09:00:00+03:00"
    # The resource agent's comparison, best first, all under the same limits.
    kinds = [o["kind"] for o in draft["alternatives"]]
    assert kinds[0] == "mobile_clinic" and "transport_program" in kinds
    assert all(o["title_ar"] for o in draft["alternatives"])
    # No referral or resident identifier reaches the board; small counts are hidden.
    text = json.dumps(room)
    assert "C1042" not in text and "R1042" not in text
    assert not any(entry["entity_id"].startswith("C") for entry in room["log"])
    for agent in room["agents"]:
        for action in agent["actions"]:
            if action["action"] == "cycle":
                continue  # server cycles are not about people
            assert action["n"] is None or action["n"] == 0 or action["n"] >= 5
    suppressed = [d for d in room["districts"] if d["suppressed"]]
    assert suppressed and all("overdue" not in d for d in suppressed)


def test_staff_sign_in_is_required(service):
    assert service.get(ROOT+"/ministry/command").status_code == 401
    assert service.post(ROOT+"/ministry/demo/simulate", json={"campaign_id": "camp_x1"}).status_code == 401


def test_simulation_runs_the_agents_through_to_impact(service):
    c = service
    _, draft = campaign_for(c)
    ok(c.post(f"{ROOT}/ministry/campaigns/{draft['id']}/approval", headers=ADMIN, json={"kind": "mobile_clinic"}))
    result = ok(c.post(ROOT+"/ministry/demo/simulate", headers=ADMIN, json={"campaign_id": draft["id"]}))
    assert result["booked"] > 100 and result["attended"] + result["missed"] == result["booked"]
    room = result["overview"]
    done = next(x for x in room["campaigns"] if x["id"] == draft["id"])
    m = done["monitor"]
    assert m["bookings"]["attended"] == result["attended"] and m["bookings"]["missed"] == result["missed"]
    assert m["delivered_invitations"] == 180
    assert m["impact"]["status"] == "estimated" and m["impact"]["comparison_district"] == "Qurtubah"
    assert m["impact"]["change_percentage_points"] > 0
    sent = {o["kind"]: o for o in room["outreach"]}
    assert sent["appointment_reminder"]["delivered"] == result["booked"]
    assert sent["rebooking_invitation"]["delivered"] == result["missed"]
    assert room["inventory"]["mobile_days"] == 3


def test_high_miss_rate_triggers_a_new_plan(service):
    c = service
    _, draft = campaign_for(c)
    ok(c.post(f"{ROOT}/ministry/campaigns/{draft['id']}/approval", headers=ADMIN, json={"kind": "mobile_clinic"}))
    result = ok(c.post(ROOT+"/ministry/demo/simulate", headers=ADMIN,
                       json={"campaign_id": draft["id"], "miss_rate": 0.4, "close_window": False}))
    done = next(x for x in result["overview"]["campaigns"] if x["id"] == draft["id"])
    assert done["review"] and done["review"]["next_proposal"]
    assert any(e["action"] == "review_outcomes" for e in result["overview"]["log"])


def test_simulation_is_demo_only(service):
    app = service.app
    app.state.settings = replace(app.state.settings, demo_mode=False)
    assert service.post(ROOT+"/ministry/demo/simulate", headers=ADMIN, json={"campaign_id": "camp_abc"}).status_code == 404
    assert service.post(ROOT+"/ministry/demo/clock?hours=2", headers=ADMIN).status_code == 404


def test_simulation_leaves_app_users_alone(service):
    c = service
    me = patient(c, 1001)  # an Al-Yarmouk resident with contact permission who has the app
    _, draft = campaign_for(c)
    ok(c.post(f"{ROOT}/ministry/campaigns/{draft['id']}/approval", headers=ADMIN, json={"kind": "mobile_clinic"}))
    ok(c.post(ROOT+"/ministry/demo/simulate", headers=ADMIN, json={"campaign_id": draft["id"]}))
    journey = ok(c.get(ROOT+"/patient/journey", headers=me))
    assert journey["current"] is None and journey["visits"] == {"missed": 0, "attended": 0}


def test_patient_inbox_journey_and_memory(service):
    c = service
    first = patient(c)
    ok(c.post(ROOT+"/operations/cases/C1042/review", headers=ADMIN))
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    assert ok(c.get(ROOT+"/patient/journey", headers=first))["stage"] == "invited"
    _, draft = campaign_for(c)
    ok(c.post(f"{ROOT}/ministry/campaigns/{draft['id']}/approval", headers=ADMIN, json={"kind": "mobile_clinic"}))
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    invited = c.app.state.db.one("""SELECT sc.resident_id FROM outreach o JOIN cases sc ON sc.id=o.case_id
                                    WHERE o.kind='campaign_invitation' AND o.status='delivered' ORDER BY o.id LIMIT 1""")
    me = patient(c, int(invited["resident_id"][1:]))
    inbox = ok(c.get(ROOT+"/patient/inbox", headers=me))["messages"]
    invite = next(m for m in inbox if m["kind"] == "campaign_invitation")
    assert invite["campaign"]["kind"] == "mobile_clinic" and invite["campaign"]["active"]
    assert ok(c.get(ROOT+"/patient/journey", headers=me))["stage"] == "invited"
    ok(c.delete(ROOT+"/patient/memory", headers=me))
    assert ok(c.get(ROOT+"/patient/memory", headers=me)) == {"saved": False}
    offers = ok(c.post(ROOT+"/patient/options", headers=me,
                       json={"barrier": "work_hours", "evening": True, "ride": True, "remember": True}))["options"]
    saved = ok(c.get(ROOT+"/patient/memory", headers=me))
    assert saved["saved"] and saved["barrier"] == "work_hours" and saved["evening"] and saved["ride"]
    booking = ok(c.post(ROOT+"/patient/confirm", headers=me, json={"offer_id": offers[0]["offer_id"], "accepted": True}))
    journey = ok(c.get(ROOT+"/patient/journey", headers=me))
    assert journey["stage"] == "booked" and journey["current"]["start"] == offers[0]["start"]

    # The day before, the follow-up agent sends a reminder for that visit.
    before = datetime.fromisoformat(offers[0]["start"]) - timedelta(hours=20)
    c.app.state.settings = replace(c.app.state.settings, demo_now=before.isoformat())
    c.app.state.orchestrator.settings = c.app.state.settings
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    inbox = ok(c.get(ROOT+"/patient/inbox", headers=me))["messages"]
    reminder = next(m for m in inbox if m["kind"] == "appointment_reminder")
    assert reminder["visit"]["start"] == offers[0]["start"]

    # A missed visit: the journey says so and the inbox offers to choose again.
    after = datetime.fromisoformat(offers[0]["start"]) + timedelta(hours=1)
    c.app.state.settings = replace(c.app.state.settings, demo_now=after.isoformat())
    c.app.state.orchestrator.settings = c.app.state.settings
    ok(c.post(ROOT+"/clinic/events", headers=CLINIC, json={"event_id": "t-miss-1", "booking_id": booking["id"], "outcome": "missed"}))
    ok(c.post(ROOT+"/operations/tick", headers=ADMIN))
    journey = ok(c.get(ROOT+"/patient/journey", headers=me))
    assert journey["stage"] == "missed" and journey["visits"]["missed"] == 1
    inbox = ok(c.get(ROOT+"/patient/inbox", headers=me))["messages"]
    rebook = next(m for m in inbox if m["kind"] == "rebooking_invitation")
    assert rebook["visit"]["status"] == "missed"
    # Choosing again never offers the slot that was missed.
    again = ok(c.post(ROOT+"/patient/options", headers=me))["options"]
    assert again and all(o["slot_id"] != offers[0]["slot_id"] for o in again)

    ok(c.delete(ROOT+"/patient/memory", headers=me))
    assert ok(c.get(ROOT+"/patient/memory", headers=me)) == {"saved": False}
