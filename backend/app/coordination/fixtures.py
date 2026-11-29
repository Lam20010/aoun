"""Deterministic synthetic Sehhaty referrals, consent, PHC capacity and travel estimates."""
from datetime import timedelta
from .. import catalog


def add_slot(c, sid, district, at, places, minutes, kind="center", campaign=None):
    fid = catalog.phc_for(district)
    facility = catalog.facility(fid)
    doctor = catalog.doctors_at(fid)[0]
    name = "العيادة المتنقلة – " + \
        catalog.DISTRICTS[district][0] if kind == "mobile_clinic" else facility["name_ar"]
    c.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              (sid, name, district, "general", at.isoformat(), places, 1, 1, kind,
               int(catalog.doctor(doctor)["gender"] == "f"), 1, facility["lat"], facility["lon"], fid, doctor))
    c.execute("INSERT INTO program_slots VALUES (?,?,?)", (sid, minutes, campaign))


def seed(db, vault, now):
    from .access_campaigns import seed_partners
    with db.tx() as c:
        seed_partners(c)
        if c.execute("SELECT case_id FROM screening_program WHERE case_id='C1042'").fetchone():
            return
        c.execute("INSERT INTO campaign_inventory VALUES (1,30000,30,6) ON CONFLICT DO NOTHING")
        groups = [("Al-Yarmouk", 900, 780, 20), ("Qurtubah", 180, 108, 8), ("Al-Naseem", 120, 72, 6)]
        number = 1000
        # All synthetic contacts are non-dialable. Contact permission applies even inside the simulation.
        encrypted = vault.encrypt("SIMULATED")
        for district, residents, overdue, places in groups:
            people, cases, members, memory = [], [], [], []
            for i in range(residents):
                rid, cid = f"R{number}", f"C{number}"
                due = i < overdue
                reason = ("far", "work_hours", "transport", "far", "fear", "work_hours")[i % 6]
                permitted = i % 13 != 0
                people.append((rid, district, "45-54", "ar", encrypted, int(permitted)))
                referred = now.date() + timedelta(days=-(i % 90 + 1) if due else 60)
                cases.append((cid, rid, "diabetes", int(due), referred.isoformat(), now.date().isoformat()))
                # The fictional pilot has been running for a month, so a campaign approved today has a baseline window.
                members.append((cid, (now - timedelta(days=30)).isoformat()))
                if permitted and i % 7 != 0:
                    memory.append((cid, reason, int(reason == "work_hours"),
                                  int(reason == "transport"), 0, now.isoformat()))
                number += 1
            c.executemany("""INSERT INTO residents (id,district,age_band,language,phone_enc,contact_permission)
                             VALUES (?,?,?,?,?,?)""", people)
            c.executemany(
                """INSERT INTO cases (id,resident_id,screening,due,due_date,cohort_entry) VALUES (?,?,?,?,?,?)""", cases)
            c.executemany("INSERT INTO screening_program VALUES (?,?)", members)
            c.executemany("INSERT INTO behavior_memory VALUES (?,?,?,?,?,?)", memory)
            for day in range(1, 10):
                for hour in (9, 18):
                    at = (now + timedelta(days=day)).replace(hour=hour, minute=0, second=0, microsecond=0)
                    add_slot(c, f"pilot-{district}-{day}-{hour}", district,
                             at, places, 12 if hour == 18 else 25)
