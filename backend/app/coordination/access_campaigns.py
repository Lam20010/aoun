"""Extend capacity at a booked venue or fund rides to existing screening slots."""
from datetime import timedelta
from .. import catalog
from .fixtures import add_slot

VENUES = {
    "workplace": ("فحص في مقر العمل", "Workplace screening", 45, 1500, 2, ("work_hours", "far")),
    "university": ("فحص في الجامعة", "University screening", 35, 1200, 2, ("work_hours", "far")),
    "residential_compound": ("فحص في المجمع السكني", "Residential-compound screening", 30, 1150, 2, ("far", "transport")),
}
TRANSPORT = "transport_program"
TITLES = {kind: spec[:2] for kind, spec in VENUES.items()}
TITLES[TRANSPORT] = ("مواصلات للفحص", "Screening transport")


def seed_partners(c):
    # Confirmed fictional partners; an unregistered venue never appears in the optimizer.
    for district, kind, minutes, shift in (("Al-Yarmouk", "workplace", 10, 16), ("Qurtubah", "university", 9, 14),
                                           ("Al-Naseem", "residential_compound", 6, 16)):
        c.execute("INSERT INTO campaign_partners VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                  (district, kind, minutes, shift, 3, catalog.DISTRICTS[district][0]))
    for d in ("Al-Yarmouk", "Qurtubah", "Al-Naseem"):
        c.execute("INSERT INTO ride_inventory VALUES (?,?) ON CONFLICT DO NOTHING", (d, 120))


def available_rides(c, district, start, end, max_minutes):
    return c.execute("""SELECT s.id,s.start_local,p.travel_minutes,s.remaining-COALESCE((SELECT SUM(g.remaining)
                        FROM ride_grants g JOIN campaigns ca ON ca.id=g.campaign_id
                        WHERE g.slot_id=s.id AND ca.status='active'),0) AS free
                        FROM slots s JOIN program_slots p ON p.slot_id=s.id WHERE s.district=? AND s.remaining>0 AND s.transport=1
                        AND s.start_local>=? AND s.start_local<? AND p.travel_minutes<=? ORDER BY p.travel_minutes,s.start_local,s.id""",
                     (district, start.isoformat(), end.isoformat(), max_minutes)).fetchall()


def alternatives(c, state, limits, budget, shifts, now):
    district = state["district"]
    items = []
    for venue in c.execute("SELECT * FROM campaign_partners WHERE district=?", (district,)).fetchall():
        kind = venue["kind"]
        if kind not in VENUES:
            continue
        per_day, cost, staff, reasons = VENUES[kind][2:]
        days = min(limits["days"], venue["days_left"], budget//cost, shifts//staff)
        seats = min(days*per_day, state["gap"], state["contactable"])
        if seats <= 0 or venue["minutes"] > limits["max_travel_minutes"]:
            continue
        days = (seats+per_day-1)//per_day
        matching = sum(state["barriers"].get(r, 0) for r in reasons)
        items.append({"kind": kind, "days": days, "seats": seats, "cost_sar": days*cost, "staff_shifts": days*staff,
                      "travel_minutes": venue["minutes"], "window": f'{venue["hour"]:02d}:00–{venue["hour"]+6:02d}:00',
                      "estimated_bookings": round(seats*(0.5+0.4*matching/max(1, state["contactable"]))),
                      "additional_clinical_places": seats})
    inventory = c.execute("SELECT remaining FROM ride_inventory WHERE district=?", (district,)).fetchone()
    days = limits["days"]
    start = (now+timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    if inventory and state["barriers"].get("transport", 0) and shifts >= 1:
        available = available_rides(c, district, start, start+timedelta(days=days), limits["max_travel_minutes"])
        seats = sum(max(0, row["free"]) for row in available)
        rides = min(seats, inventory["remaining"], budget//55, state["barriers"]["transport"])
        if rides > 0:
            capacity = 0
            for row in available:
                capacity += max(0, row["free"])
                if capacity >= rides:
                    break
            items.append({"kind": TRANSPORT, "days": days, "seats": rides, "cost_sar": rides*55, "staff_shifts": 1,
                          "travel_minutes": row["travel_minutes"], "window": "existing appointment times", "estimated_bookings": round(rides*0.7),
                          "additional_clinical_places": 0})
    return items


def allocate(c, selected, district, cid, now):
    kind = selected["kind"]
    seats, days = selected["seats"], selected["days"]
    if kind == TRANSPORT:
        changed = c.execute("UPDATE ride_inventory SET remaining=remaining-? WHERE district=? AND remaining>=?",
                            (seats, district, seats)).rowcount
        if changed != 1:
            raise ValueError("ride_inventory_changed")
        start = (now+timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        left = seats
        for slot in available_rides(c, district, start, start+timedelta(days=days), selected["travel_minutes"]):
            count = min(max(0, slot["free"]), left)
            if count:
                c.execute("INSERT INTO ride_grants VALUES (?,?,?,?)", (cid, slot["id"], count, count))
                left -= count
            if not left:
                break
        if left:
            raise ValueError("ride_capacity_changed")
        return True
    if kind not in VENUES:
        return False
    row = c.execute("SELECT * FROM campaign_partners WHERE district=? AND kind=?", (district, kind)).fetchone()
    if c.execute("UPDATE campaign_partners SET days_left=days_left-? WHERE district=? AND kind=? AND days_left>=?",
                 (days, district, kind, days)).rowcount != 1:
        raise ValueError("venue_capacity_changed")
    for i in range(days*6):
        count = seats//(days*6)+int(i < seats % (days*6))
        if count:
            at = (now+timedelta(days=1+i//6)).replace(hour=row["hour"]+i % 6, minute=0, second=0, microsecond=0)
            sid = f"{cid}-{i}"
            add_slot(c, sid, district, at, count, row["minutes"], campaign=cid)
            c.execute("UPDATE slots SET center=? WHERE id=?", (VENUES[kind][0]+" – "+row["name"], sid))
    return True


def claim_ride(c, bid, sid):
    if c.execute("SELECT 1 FROM ride_usage WHERE booking_id=?", (bid,)).fetchone():
        return
    row = c.execute("""SELECT g.campaign_id FROM ride_grants g JOIN campaigns ca ON ca.id=g.campaign_id
                       WHERE ca.status='active' AND g.slot_id=? AND g.remaining>0
                       ORDER BY ca.approved_at,ca.id LIMIT 1""", (sid,)).fetchone()
    if row:
        claimed = c.execute("UPDATE ride_grants SET remaining=remaining-1 WHERE campaign_id=? AND slot_id=? AND remaining>0",
                            (row["campaign_id"], sid)).rowcount
        if not claimed:
            return
        c.execute("INSERT INTO ride_usage VALUES (?,?,?)", (bid, row["campaign_id"], sid))


def release_ride(c, booking_id, *, cancelled=False):
    # Return a cancelled ride to the same slot's reservation exactly once.
    grant = c.execute("SELECT campaign_id,slot_id FROM ride_usage WHERE booking_id=?", (booking_id,)).fetchone()
    if grant and c.execute("DELETE FROM ride_usage WHERE booking_id=?", (booking_id,)).rowcount:
        if cancelled:
            c.execute("INSERT INTO cancelled_campaign_rides VALUES (?,?) ON CONFLICT DO NOTHING",
                      (booking_id, grant["campaign_id"]))
        campaign = c.execute("SELECT status,district FROM campaigns WHERE id=?",
                             (grant["campaign_id"],)).fetchone()
        if campaign["status"] != "active":
            c.execute("UPDATE ride_inventory SET remaining=remaining+1 WHERE district=?", (campaign["district"],))
            return
        c.execute("UPDATE ride_grants SET remaining=remaining+1 WHERE campaign_id=? AND slot_id=?",
                  (grant["campaign_id"], grant["slot_id"]))


def return_unused_rides(c, cid, district):
    unused = c.execute(
        "SELECT COALESCE(SUM(remaining),0) AS n FROM ride_grants WHERE campaign_id=?", (cid,)).fetchone()["n"]
    if unused:
        c.execute("UPDATE ride_inventory SET remaining=remaining+? WHERE district=?", (unused, district))
        c.execute("UPDATE ride_grants SET remaining=0 WHERE campaign_id=?", (cid,))
