"""Transactional coordination. The same cycle runs in the API lifespan and the rehearsal command."""
import asyncio
import json
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta

from fastapi import HTTPException
from . import campaigns, caller, followup, individual, personalization, access_campaigns, device
from .common import clock, trace


class Orchestrator:
    def __init__(self, db, settings, vault):
        self.vault = vault
        self.db = db
        self.settings = settings
        self.last_cycle = None
        self.cycles = 0

    def discover(self, c, now):
        # The synthetic Sehhaty feed supplies the due flag. Reading a referral never grants contact consent.
        due = personalization.work_queue(c, now)
        for row in due:
            individual.identify(c, row["id"], now)
        districts = c.execute("""SELECT DISTINCT r.district FROM screening_program p
                                 JOIN cases sc ON sc.id=p.case_id JOIN residents r ON r.id=sc.resident_id
                                 WHERE NOT EXISTS (SELECT 1 FROM campaigns ca WHERE ca.district=r.district
                                                   AND ca.status IN ('proposed','active'))""").fetchall()
        for row in districts:
            state = campaigns.district_state(c, row["district"], now)
            if state["suppressed"]:
                continue
            limits = campaigns.DEFAULT_LIMITS
            if campaigns.options(c, state, limits, now):
                campaigns.propose(c, row["district"], limits, now)

    def tick(self):
        now = clock(self.settings)
        with self.db.tx() as c:
            c.execute("DELETE FROM turn_context WHERE expires_at<=?", (now.isoformat(),))
            device.expire_calls(c)
            self.discover(c, now)
            active = c.execute(
                "SELECT * FROM campaigns WHERE status='active' ORDER BY approved_at,id").fetchall()
            for row in active:
                decision = json.loads(row["decision"])
                last_day = datetime.fromisoformat(row["approved_at"]).date(
                ) + timedelta(days=decision["selected"]["days"])
                if now.date() > last_day or (now.date() == last_day and now.hour >= 22):
                    c.execute("UPDATE campaigns SET status='closed' WHERE id=?", (row["id"],))
                    access_campaigns.return_unused_rides(c, row["id"], row["district"])
                    trace(c, "city_intelligence", "close_campaign", row["id"], "window_ended", now)
                observed = campaigns.monitor(c, row["id"], now)
                if observed["next_action"] != "review_barriers_and_replan":
                    continue
                if c.execute("SELECT 1 FROM campaign_reviews WHERE campaign_id=?", (row["id"],)).fetchone():
                    continue
                try:
                    draft = campaigns.propose(c, row["district"], decision["constraints"], now)
                except HTTPException as exc:
                    if exc.detail not in ("no_feasible_intervention", "insufficient_cohort"):
                        raise
                    draft = None
                c.execute("INSERT INTO campaign_reviews VALUES (?,?,?)",
                          (row["id"], draft["id"] if draft else None, now.isoformat()))
                trace(c, "city_intelligence", "review_outcomes", row["id"], observed["next_action"], now)
            result = followup.deliver(c, now)
            # The follow-up agent's phone step: invited people who have not booked, highest priority first.
            opened, calls = caller.plan(c, now, self.settings, self.vault)
            result = {**result, "calls": opened, "dialled": len(calls)}
        caller.dial(self.db, self.settings, calls)
        device.dispatch(self.db, self.vault, now)
        self.cycles += 1
        self.last_cycle = {"at": now.isoformat(), **result}
        return result


@asynccontextmanager
async def lifespan(app):
    stopped = asyncio.Event()

    async def run():
        while not stopped.is_set():
            try:
                await asyncio.to_thread(app.state.orchestrator.tick)
            except Exception:
                logging.getLogger("aoun").exception("Coordination cycle failed; pending work will retry")
            try:
                await asyncio.wait_for(stopped.wait(), timeout=10)
            except asyncio.TimeoutError:
                pass
    worker = asyncio.create_task(run())
    try:
        yield
    finally:
        stopped.set()
        await worker
        app.state.db.close()
