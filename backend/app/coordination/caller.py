"""The follow-up agent's phone step: Rufaida or Rafeed calls, outside the app, the people who were invited and have
not booked, highest outreach priority first.

Rules, all checked again at the moment of calling:
- the referral is still open and due, the person allows contact, and nothing is booked;
- the invitation reached them at least AOUN_CALL_AFTER_HOURS ago (default 24);
- calling hours in Riyadh: 10:00–20:00, never during Friday prayer (11:00–14:00);
- at most one call per person every 3 days, and a batch of AOUN_CALLS_PER_CYCLE (default 3) at most every
  AOUN_CALL_EVERY_MINUTES (default 10), so the cycle every 10 seconds does not turn into a call centre;
- a real phone call is placed only when AOUN_OUTBOUND_CALLS=1 and the ElevenLabs keys are set, and never to a
  fictional number. Otherwise the call is recorded as planned ("dry run"), so the board shows what would happen.
Only the language goes to ElevenLabs: no name, ID or condition.
"""
import logging
import os
from datetime import datetime, timedelta, timezone

import httpx

from .. import link
from ..security import hash_token, new_id
from ..tools import place_hold
from .common import trace
from .personalization import _referrals, _score

OUTBOUND_URL = "https://api.elevenlabs.io/v1/convai/twilio/outbound-call"
COOLDOWN = timedelta(days=3)


def _settings():
    return (int(os.getenv("AOUN_CALL_AFTER_HOURS", "24")), int(os.getenv("AOUN_CALLS_PER_CYCLE", "3")),
            os.getenv("AOUN_OUTBOUND_CALLS") == "1")


def calling_hours(now):
    if not 10 <= now.hour < 20:
        return False
    return not (now.weekday() == 4 and 11 <= now.hour < 14)


def plan(c, now, settings, vault):
    """Pick and open this cycle's calls inside the coordination transaction. Returns (calls opened, the ones to dial)."""
    after, per_cycle, live = _settings()
    if not calling_hours(now):
        return 0, []
    every = int(os.getenv("AOUN_CALL_EVERY_MINUTES", "10"))
    last = c.execute("SELECT MAX(at) AS at FROM agent_trace WHERE action='outbound_call'").fetchone()["at"]
    if last and datetime.fromisoformat(last) > now - timedelta(minutes=every):
        return 0, []
    since = (now - timedelta(hours=after)).isoformat()
    where = """sc.status='open' AND sc.due=1 AND sc.due_date<=? AND r.contact_permission=1
               AND EXISTS (SELECT 1 FROM outreach o WHERE o.case_id=sc.id AND o.status='delivered'
                           AND o.kind IN ('screening_invitation','campaign_invitation','rebooking_invitation') AND o.delivered_at<=?)
               AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.case_id=sc.id AND b.status='confirmed')
               AND NOT EXISTS (SELECT 1 FROM call_sessions cs WHERE cs.case_id=sc.id AND cs.created_at>?)"""
    rows = _referrals(c, now, where, (now.date().isoformat(), since, (now - COOLDOWN).astimezone(timezone.utc).isoformat()))
    rows = sorted(rows, key=lambda row: (-_score(row, now)["priority"], row["due_date"], row["id"]))[:per_cycle]
    dial = []
    for row in rows:
        person = c.execute("SELECT * FROM residents WHERE id=?", (row["resident_id"],)).fetchone()
        case = c.execute("SELECT * FROM cases WHERE id=?", (row["id"],)).fetchone()
        voice = "rafeed" if person["gender"] == "m" else "rufaida"
        call_id = new_id("call")
        created = now.astimezone(timezone.utc)
        c.execute("""INSERT INTO call_sessions (id, conv_hash, case_id, agent, language, created_at, expires_at)
                     VALUES (?,?,?,?,?,?,?)""",
                  (call_id, None, row["id"], voice, person["language"], created.isoformat(),
                   (created + timedelta(minutes=settings.token_ttl_minutes)).isoformat()))
        link.record_case(c, row["id"], "contacted")
        phone = vault.decrypt(person["phone_enc"])
        real = bool(live and settings.elevenlabs_api_key and settings.phone_number_id and phone != "SIMULATED")
        if real:  # hold the earliest place so the agent can offer it; a planned call holds nothing
            place_hold(c, call_id, row["id"], person["district"], case["screening"], now)
        trace(c, "follow_up", "outbound_call", row["id"], "placed" if real else "dry_run", now)
        if real:
            dial.append({"call_id": call_id, "phone": phone, "language": person["language"],
                         "agent": settings.agent_rafeed if voice == "rafeed" else settings.agent_rufaida})
    return len(rows), dial


def dial(db, settings, calls):
    """Place the planned phone calls (outside the database transaction) and bind each conversation to its call."""
    for call in calls:
        payload = {"agent_id": call["agent"], "agent_phone_number_id": settings.phone_number_id, "to_number": call["phone"],
                   "conversation_initiation_client_data": {"conversation_config_override": {"agent": {"language": call["language"]}}}}
        try:
            r = httpx.post(OUTBOUND_URL, json=payload, headers={"xi-api-key": settings.elevenlabs_api_key}, timeout=20)
            r.raise_for_status()
            conv = (r.json() or {}).get("conversation_id")
            if conv:
                with db.tx() as c:
                    c.execute("UPDATE call_sessions SET conv_hash=? WHERE id=?", (hash_token(conv), call["call_id"]))
        except Exception:
            logging.getLogger("aoun").warning("Outbound call could not be placed; it will not be retried for 3 days")
            with db.tx() as c:
                c.execute("UPDATE call_sessions SET status='ended', outcome='no_answer' WHERE id=?", (call["call_id"],))
