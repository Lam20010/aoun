"""Deliver an opted-in resident's incoming-call notification and recheck it on answer."""
import os
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ..patient import current_patient, plan_for_case
from ..tools import km, place_hold
from ..security import hash_token, new_id
from .common import clock

router = APIRouter(prefix="/v2/patient")
WINDOW = timedelta(minutes=15)


class Device(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(max_length=220, pattern=r"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$")


def enabled():
    return os.getenv("AOUN_DEVICE_ALERTS_ENABLED") == "1"


def revoke(c, resident_id):
    c.execute("""UPDATE call_alerts SET status='expired' WHERE token_hash IN
                 (SELECT token_hash FROM call_devices WHERE resident_id=?)""", (resident_id,))
    c.execute("DELETE FROM call_devices WHERE resident_id=?", (resident_id,))


@router.get("/call-device")
def device_state(request: Request, person=Depends(current_patient)):
    row = request.app.state.db.one("SELECT 1 FROM call_devices WHERE resident_id=?", person["id"])
    return {"available": enabled(), "registered": bool(row)}


@router.put("/call-device")
def register(body: Device, request: Request, person=Depends(current_patient)):
    if not enabled():
        raise HTTPException(503, "device_alerts_unconfigured")
    rid = person["id"]
    fingerprint = hash_token(body.token)
    with request.app.state.db.tx() as c:
        if not c.execute("SELECT contact_permission FROM residents WHERE id=?", (rid,)).fetchone()["contact_permission"]:
            raise HTTPException(409, "calls_disabled")
        # A newly signed-in profile takes ownership of this installation. Old alerts cannot follow it.
        for old in c.execute("""SELECT resident_id FROM call_devices WHERE
                                (token_hash=? AND resident_id<>?) OR (resident_id=? AND token_hash<>?)""",
                             (fingerprint, rid, rid, fingerprint)).fetchall():
            revoke(c, old["resident_id"])
        c.execute("""INSERT INTO call_devices VALUES (?,?,?) ON CONFLICT(resident_id) DO UPDATE SET
                     token_hash=excluded.token_hash,token_enc=excluded.token_enc""",
                  (rid, fingerprint, request.app.state.vault.encrypt(body.token)))
    return {"registered": True}


@router.delete("/call-device")
def unregister(request: Request, person=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        revoke(c, person["id"])
    return {"registered": False}


def enqueue(c, job):
    if job["kind"] not in ("screening_invitation", "rebooking_invitation", "campaign_invitation"):
        return
    c.execute("""INSERT INTO call_alerts (id,outreach_id,token_hash,status)
                 SELECT ?,?,d.token_hash,'pending' FROM call_devices d JOIN cases sc ON sc.resident_id=d.resident_id
                 WHERE sc.id=? ON CONFLICT(outreach_id) DO NOTHING""", (new_id("ring"), job["id"], job["case_id"]))


def _eligible(c, ring, now):
    row = c.execute("""SELECT o.case_id,sc.resident_id,r.language,d.token_enc,d.token_hash FROM call_alerts a
             JOIN outreach o ON o.id=a.outreach_id JOIN cases sc ON sc.id=o.case_id
             JOIN residents r ON r.id=sc.resident_id JOIN call_devices d ON d.resident_id=r.id AND d.token_hash=a.token_hash
             LEFT JOIN campaigns ca ON ca.id=o.campaign_id
             WHERE a.id=? AND a.status IN ('pending','sending','accepted','unknown') AND o.status='delivered'
             AND o.delivered_at>=? AND r.contact_permission=1 AND sc.due=1 AND sc.due_date<=?
             AND sc.status='open' AND (o.campaign_id IS NULL OR ca.status='active')""",
                    (ring, (now-WINDOW).isoformat(), now.date().isoformat())).fetchone()
    return row


def invited_case(c, ring, resident_id, now):
    row = _eligible(c, ring, now)
    if not row or row["resident_id"] != resident_id:
        raise HTTPException(404, "invitation_expired")
    return row["case_id"]


@router.get("/call-invitations/{ring}")
def preview(ring: str, request: Request, person=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        return {"case_id": invited_case(c, ring, person["id"], clock(request.app.state.settings))}


class Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    voice: str = Field(pattern="^[fm]$")
    lang: str = Field(pattern="^(ar|en|ur|hi|bn|fil|id)$")


class Conversation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conversation_id: str = Field(min_length=6, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")


class Location(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    allow: bool
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)


@router.post("/call-invitations/{ring}/answer")
def answer(ring: str, body: Answer, request: Request, person=Depends(current_patient)):
    settings = request.app.state.settings
    now = clock(settings)
    with request.app.state.db.tx() as c:
        previous = c.execute("""SELECT a.call_id,s.conv_hash,s.agent FROM app_calls a JOIN call_sessions s ON s.id=a.call_id
                                JOIN cases sc ON sc.id=s.case_id JOIN residents r ON r.id=sc.resident_id
                                JOIN call_alerts ca ON ca.id=a.invitation_id
                                WHERE a.invitation_id=? AND r.id=? AND r.contact_permission=1 AND sc.status='open'
                                AND ca.status='answered' AND s.status='active' AND s.expires_at>?""",
                             (ring, person["id"], datetime.now(timezone.utc).isoformat())).fetchone()
        if previous:
            if previous["conv_hash"]:
                raise HTTPException(409, "invitation_already_answered")
            return {"k": previous["call_id"], "agent_id": settings.agent_rufaida if previous["agent"] == "rufaida" else settings.agent_rafeed}
        cid = invited_case(c, ring, person["id"], now)
        referral = c.execute("SELECT screening FROM cases WHERE id=?", (cid,)).fetchone()
        call_id = new_id("ringcall")
        agent = "rufaida" if body.voice == "f" else "rafeed"
        wall = datetime.now(timezone.utc)
        c.execute("""INSERT INTO call_sessions (id,case_id,agent,language,created_at,expires_at) VALUES (?,?,?,?,?,?)""",
                  (call_id, cid, agent, body.lang, wall.isoformat(), (wall+timedelta(minutes=30)).isoformat()))
        c.execute("INSERT INTO app_calls (call_id,invitation_id) VALUES (?,?)", (call_id, ring))
        c.execute("UPDATE call_alerts SET status='answered' WHERE id=?", (ring,))
        place_hold(c, call_id, cid, person["district"], referral["screening"], now)
    return {"k": call_id, "agent_id": settings.agent_rufaida if body.voice == "f" else settings.agent_rafeed}


def _my_call(c, call, person, active=True):
    row = c.execute("""SELECT s.*,a.location,r.contact_permission FROM app_calls a JOIN call_sessions s ON s.id=a.call_id
                       JOIN cases sc ON sc.id=s.case_id JOIN residents r ON r.id=sc.resident_id
                       WHERE a.call_id=? AND r.id=?""", (call, person["id"])).fetchone()
    if not row or datetime.fromisoformat(row["expires_at"]) <= datetime.now(timezone.utc):
        raise HTTPException(404, "call_expired")
    if active and (row["status"] != "active" or not row["contact_permission"]):
        raise HTTPException(409, "call_closed")
    return row


@router.post("/calls/{call}/bind")
def bind(call: str, body: Conversation, request: Request, person=Depends(current_patient)):
    digest = hash_token(body.conversation_id)
    with request.app.state.db.tx() as c:
        session = _my_call(c, call, person)
        if session["conv_hash"] == digest:
            return {"ok": True}
        if session["conv_hash"] or c.execute("SELECT 1 FROM call_sessions WHERE conv_hash=?", (digest,)).fetchone():
            raise HTTPException(409, "conversation_already_bound")
        c.execute("UPDATE call_sessions SET conv_hash=? WHERE id=?", (digest, call))
    return {"ok": True}


@router.get("/calls/{call}/status")
def status(call: str, request: Request, person=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        return {"location": _my_call(c, call, person)["location"]}


@router.post("/calls/{call}/location")
def location(call: str, body: Location, request: Request, person=Depends(current_patient)):
    with request.app.state.db.tx() as c:
        if _my_call(c, call, person)["location"] != "asked":
            raise HTTPException(409, "location_not_requested")
        if body.allow and body.lat is not None and body.lon is not None:
            centers = c.execute("SELECT DISTINCT lat,lon FROM slots WHERE lat<>0").fetchall()
            if centers:
                distance = min(km(body.lat, body.lon, row["lat"], row["lon"]) for row in centers)
                c.execute("UPDATE call_sessions SET distance_km=? WHERE id=?", (round(distance, 1), call))
        c.execute("UPDATE app_calls SET location=? WHERE call_id=?",
                  ("allowed" if body.allow else "refused", call))
    return {"ok": True}


@router.get("/calls/{call}/plan")
def plan(call: str, request: Request, person=Depends(current_patient)):
    db = request.app.state.db
    with db.tx() as c:
        row = _my_call(c, call, person, active=False)
        return {**plan_for_case(db, row["case_id"], call), "language": row["language"]}


def expire_calls(c):
    wall = datetime.now(timezone.utc).isoformat()
    rows = c.execute("""SELECT h.id,h.slot_id FROM app_calls a JOIN call_sessions s ON s.id=a.call_id
                        JOIN holds h ON h.call_id=s.id WHERE h.status='held' AND (s.expires_at<=? OR s.status='ended')""",
                     (wall,)).fetchall()
    for hold in rows:
        c.execute("UPDATE holds SET status='released' WHERE id=?", (hold["id"],))
        c.execute("UPDATE slots SET remaining=remaining+1 WHERE id=?", (hold["slot_id"],))
    c.execute("""UPDATE call_sessions SET status='ended' WHERE status='active' AND expires_at<=?
                 AND EXISTS (SELECT 1 FROM app_calls a WHERE a.call_id=call_sessions.id)""", (wall,))


def dispatch(db, vault, now, http=httpx.post):
    if not enabled():
        return
    for item in db.all("SELECT id FROM call_alerts WHERE status='pending' ORDER BY outreach_id LIMIT 20"):
        ring = item["id"]
        with db.tx() as c:
            if not c.execute("UPDATE call_alerts SET status='sending' WHERE id=? AND status='pending'", (ring,)).rowcount:
                continue
            row = _eligible(c, ring, now)
            if not row:
                c.execute("UPDATE call_alerts SET status='expired' WHERE id=?", (ring,))
                continue
        arabic = row["language"] == "ar"
        payload = {"to": vault.decrypt(row["token_enc"]), "title": "عون" if arabic else "Aoun",
                   "body": "مكالمة من عون. اضغطي لعرضها." if arabic else "Incoming call from Aoun. Tap to open.",
                   "sound": "default", "channelId": "aoun-calls", "ttl": int(WINDOW.total_seconds()),
                   "data": {"type": "aoun_call", "invitation": ring}}
        headers = {}
        token = os.getenv("EXPO_ACCESS_TOKEN")
        if token:
            headers["Authorization"] = "Bearer "+token
        status, ticket, unregistered = "unknown", None, False
        try:
            response = http("https://exp.host/--/api/v2/push/send", json=payload, headers=headers, timeout=4)
            response.raise_for_status()
            data = response.json()["data"]
            if data["status"] == "ok" and isinstance(data.get("id"), str):
                status, ticket = "accepted", data["id"]
            elif data["status"] == "error":
                status = "rejected"
                unregistered = data.get("details", {}).get("error") == "DeviceNotRegistered"
        except (httpx.HTTPError, KeyError, TypeError, ValueError):
            # A timeout can follow acceptance. The inbox remains available; avoid ringing twice.
            pass
        with db.tx() as c:
            c.execute("UPDATE call_alerts SET status=?,ticket=? WHERE id=? AND status='sending'", (status, ticket, ring))
            if unregistered:
                c.execute("DELETE FROM call_devices WHERE resident_id=? AND token_hash=?",
                          (row["resident_id"], row["token_hash"]))
