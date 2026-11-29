"""Run both judging scenarios through the real HTTP handlers in a fresh, disposable database."""
import logging
import secrets
import tempfile
from pathlib import Path
from dataclasses import replace
from datetime import datetime, timedelta

from fastapi.testclient import TestClient
from app.config import Settings
from app.main import create_app


def run():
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
                print(
                    f"  {option['kind']}: {option['seats']} places, SAR {option['cost_sar']:,}, {option['staff_shifts']} staff shifts")
            campaign = "/v2/ministry/campaigns/"+plan["id"]
            allocation = request("POST", campaign+"/approval", admin,
                                 kind=plan["alternatives"][0]["kind"])["allocated"]
            print(f"MOH approved {allocation['kind']} | {allocation['window']} for {allocation['days']} days")
            info = request("POST", "/v2/patient/options", patient,
                           barrier="work_hours", evening=True, ride=True, remember=True)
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


if __name__ == "__main__":
    run()
