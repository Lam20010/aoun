"""Run both judging scenarios through the real HTTP handlers in a fresh, disposable database."""
import argparse
import logging
from contextlib import nullcontext
import secrets
import tempfile
from unittest.mock import patch
from pathlib import Path
from dataclasses import replace
from datetime import datetime, timedelta

from fastapi.testclient import TestClient
from app.config import Settings
from app.coordination import dialogue
from app.main import create_app
from app.security import hash_token


def rehearse_impact(settings):
    """Advance two synthetic referral cohorts across equal observation windows."""
    app = create_app(settings)
    db = app.state.db
    origin = datetime.fromisoformat(settings.demo_now)
    admin = {"X-Admin-Key": settings.admin_key}
    clinic = {"X-Clinic-Key": settings.clinic_key}

    def advance(at):
        app.state.settings = replace(settings, demo_now=at.isoformat())
        app.state.orchestrator.settings = app.state.settings

    try:
        from contextlib import closing
        with closing(TestClient(app)) as client:
            def request(method, path, headers, payload=None):
                response = client.request(method, path, headers=headers, json=payload)
                response.raise_for_status()
                return response.json()

            def visits(district, day, number, campaign=None):
                people = db.all("""SELECT sc.id,sc.resident_id FROM cases sc JOIN residents r ON r.id=sc.resident_id
                                   JOIN screening_program sp ON sp.case_id=sc.id WHERE r.district=? AND sc.due=1
                                   AND r.contact_permission=1 AND sc.status='open' ORDER BY sc.id LIMIT ?""", district, number)
                slots = db.all("""SELECT s.id,s.start_local,s.remaining FROM slots s JOIN program_slots p ON s.id=p.slot_id
                                  WHERE s.district=? AND s.start_local>=? AND COALESCE(p.campaign_id,'')=?
                                  ORDER BY s.start_local,s.id""", district, (origin+timedelta(days=day)).replace(hour=0).isoformat(), campaign or "")
                capacity = (slot for slot in slots for _ in range(slot["remaining"]))
                scheduled = []
                for person in people:
                    slot = next(capacity)
                    # Issue a unique identity for each fictional participant inside this disposable database.
                    token = secrets.token_hex(32)
                    with db.tx() as c:
                        c.execute("INSERT INTO patient_tokens VALUES (?,?,?)",
                                  (hash_token(token), person["resident_id"], settings.demo_now))
                    request("POST", "/patient/book", {"Authorization": "Bearer "+token}, {"slot_id": slot["id"]})
                    booking = db.one(
                        "SELECT id FROM bookings WHERE case_id=? AND status='confirmed'", person["id"])
                    scheduled.append((datetime.fromisoformat(slot["start_local"]), booking["id"]))
                assert len(scheduled) == number
                return scheduled

            def complete(scheduled):
                for when, bid in sorted(scheduled):
                    advance(when+timedelta(minutes=10))
                    request("POST", "/v2/clinic/events", clinic,
                            {"event_id": "obs-"+bid, "booking_id": bid, "outcome": "completed"})

            complete(visits("Al-Yarmouk", 2, 45)+visits("Qurtubah", 2, 9))
            advance(origin+timedelta(days=5))
            proposal = request("POST", "/v2/ministry/districts/Al-Yarmouk/proposals", admin, {})
            url = "/v2/ministry/campaigns/"+proposal["id"]
            approval = request("POST", url+"/approval", admin, {"kind": "mobile_clinic"})
            window = approval["impact"]
            assert window["status"] == "observing"
            complete(visits("Al-Yarmouk", 6, 90, proposal["id"])+visits("Qurtubah", 6, 9))
            advance(datetime.fromisoformat(window["available_at"]))
            result = request("GET", url+"/impact", admin)
            assert result["comparison_district"] == "Qurtubah" and result["change_percentage_points"] == 5.0
            print("Synthetic observed completion | Al-Yarmouk 45/900 → 90/900; Qurtubah 9/180 → 9/180.")
            print("Matched before/after difference | +5.0 percentage points in this rehearsal.")
    finally:
        db.close()


def run(*, live_model=False):
    if live_model and not dialogue.configured():
        raise SystemExit("--live-model requires ANTHROPIC_API_KEY and AOUN_REASONING_MODEL in the environment.")
    logging.disable(logging.INFO)
    with tempfile.TemporaryDirectory(prefix="aoun-rehearsal-") as folder:
        settings = Settings(tool_key=secrets.token_hex(), admin_key=secrets.token_hex(), webhook_secret=secrets.token_hex(),
                            phone_enc_key=secrets.token_hex(), db_path=str(Path(folder)/"rehearsal.db"),
                            elevenlabs_api_key="", phone_number_id="", agent_rafeed="", agent_rufaida="", token_ttl_minutes=60,
                            demo_mode=True, demo_now="2026-11-29T09:00:00+03:00", clinic_key=secrets.token_hex())
        app = create_app(settings)
        client = TestClient(app)
        admin = {"X-Admin-Key": settings.admin_key}
        clinic = {"X-Clinic-Key": settings.clinic_key}

        def request(verb, path, role, **body):
            response = client.request(verb, path, headers=role, json=body or None)
            response.raise_for_status()
            return response.json()

        def arrive(iso):
            # Advance the synthetic clinic clock to the actual visit before reporting its outcome.
            now = datetime.fromisoformat(iso) + timedelta(minutes=15)
            app.state.settings = replace(app.state.settings, demo_now=now.isoformat())
            app.state.orchestrator.settings = app.state.settings

        try:
            token = request("POST", "/v2/demo/1042", admin)["token"]
            patient = {"Authorization": "Bearer "+token}
            request("POST", "/v2/operations/cases/C1042/review", admin)
            request("POST", "/v2/operations/tick", admin)
            plans = request("GET", "/v2/ministry/campaigns", admin)["campaigns"]
            plan = next(p for p in plans if p["district"] == "Al-Yarmouk")
            inputs = plan["inputs"]
            print(
                f"Al-Yarmouk | {inputs['overdue']} overdue · {inputs['available_slots']} existing places · gap {inputs['gap']}")
            for option in plan["alternatives"]:
                unit = "rides to existing slots" if option["kind"] == "transport_program" else "screening places"
                print(
                    f"  {option['kind']}: {option['seats']} {unit}, SAR {option['cost_sar']:,}, {option['staff_shifts']} staff shifts")
            campaign = "/v2/ministry/campaigns/"+plan["id"]
            allocation = request("POST", campaign+"/approval", admin,
                                 kind=plan["alternatives"][0]["kind"])["allocated"]
            print(f"MOH approved {allocation['kind']} | {allocation['window']} for {allocation['days']} days")
            request("PUT", "/v2/patient/intelligence-permissions", patient,
                    allow_history=False, allow_learning=True, allow_model=True)
            model_environment = nullcontext() if live_model else patch.dict("os.environ", {"ANTHROPIC_API_KEY": ""})
            with model_environment:
                info = request("POST", "/v2/patient/referrals/C1042/turn", patient,
                               utterance="أبي موعد مسائي بعد الدوام وأحتاج توصيل", allow_model_processing=True,
                               remember_preferences=True)
            expected = "anthropic" if live_model else "offline_demo"
            assert info["reasoning_source"] == expected and info["action"] == "search_slots"
            assert info["requested"]["ride"] and info["requested"]["evening"] and info["options"]
            print(f"Rufaydah | {expected} Arabic scheduling turn → evening offer with a ride")
            first = info["options"][0]
            confirm_path = "/v2/patient/confirm"
            booking = request("POST", confirm_path, patient, offer_id=first["offer_id"], accepted=True)
            card = request("GET", "/patient/plan", patient)
            print(f"#1042 accepted | {first['center']} · {first['start']} · ride {card['ride']['status']}")
            arrive(first["start"])
            request("POST", "/v2/clinic/events", clinic, event_id="rehearsal-missed",
                    booking_id=booking["id"], outcome="missed")
            request("POST", "/v2/operations/tick", admin)
            inbox = request("GET", "/v2/patient/inbox", patient)["messages"]
            assert any(m["kind"] == "rebooking_invitation" for m in inbox)
            next_offer = request("POST", "/v2/patient/options", patient)["options"][0]
            new_booking = request("POST", confirm_path, patient,
                                  offer_id=next_offer["offer_id"], accepted=True)
            assert next_offer["slot_id"] != first["slot_id"]
            arrive(next_offer["start"])
            request("POST", "/v2/clinic/events", clinic, event_id="rehearsal-completed",
                    booking_id=new_booking["id"], outcome="completed")
            report = request("GET", campaign, admin)
            assert report["bookings"]["attended"] == 1
            print(
                f"Clinic reported a missed visit. Follow-up delivered a new invitation. Patient accepted {next_offer['start']}.")
            print(
                f"Campaign record | {report['bookings']['missed']} missed visit · {report['bookings']['attended']} verified completion")
        finally:
            client.close()
            app.state.db.close()

        rehearse_impact(replace(settings, db_path=str(Path(folder)/"impact.db")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live-model", action="store_true", help="Send one synthetic Arabic scheduling request to the configured model.")
    run(live_model=parser.parse_args().live_model)
