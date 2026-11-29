"""Operational outreach priority and consented intervention outcomes for the pilot."""
from datetime import date
from ..catalog import FAMILY_TO_SCREENING
from .common import eligibility


def _referrals(c, now, clause, args):
    return c.execute("""SELECT sc.id,sc.due_date,sc.screening,sc.resident_id,
                        COALESCE(cp.allow_history,0) AS allowed,rr.priority AS clinic_priority,
                        CASE WHEN cp.allow_history=1 THEN r.age_band END AS age_band,
                        fh.codes AS family_codes,
                        (SELECT rec.flag FROM records rec WHERE cp.allow_history=1 AND rec.kind='lab'
                         AND rec.resident_id=sc.resident_id AND rec.screening=sc.screening AND rec.taken_at<=?
                         ORDER BY rec.taken_at DESC,rec.id DESC LIMIT 1) AS previous_flag
                        FROM cases sc JOIN residents r ON r.id=sc.resident_id
                        LEFT JOIN care_permissions cp ON cp.resident_id=r.id
                        LEFT JOIN family_history fh ON fh.resident_id=r.id AND cp.allow_history=1
                        LEFT JOIN referral_review rr ON rr.case_id=sc.id WHERE """ + clause,
                     (now.isoformat(), *args)).fetchall()


def _score(row, now):
    days = max(0, (now.date() - date.fromisoformat(row["due_date"][:10])).days)
    priority = days
    reasons = ["due_referral"]
    if row["clinic_priority"] == "expedited":
        priority += 1000
        reasons.append("clinician_requested_earlier_review")
    if row["allowed"]:
        codes = (row["family_codes"] or "").split(",")
        if any(FAMILY_TO_SCREENING.get(code.strip()) == row["screening"] for code in codes):
            priority += 7
            reasons.append("recorded_family_history_matches_referral")
        if row["previous_flag"] in ("high", "low", "positive"):
            priority += 14
            reasons.append("prior_result_flagged_by_source")
        if row["screening"] == "diabetes" and row["age_band"] in ("35-44", "45-54", "55-64", "65+"):
            priority += 2
            reasons.append("adult_diabetes_screening_age_band")
    return {"priority": priority, "overdue_days": days, "reasons": reasons,
            "history_used": bool(row["allowed"]), "type": "illustrative_outreach_order"}


def outreach_profile(c, case, now):
    status = eligibility(case, now)
    if status != "eligible":
        return {"priority": None, "reasons": [status], "history_used": False, "type": "illustrative_outreach_order"}
    row, = _referrals(c, now, "sc.id=?", (case["id"],))
    return _score(row, now)


def work_queue(c, now):
    # Filter and rank the eligible cohort before limiting a batch.
    where = """sc.status='open' AND sc.due=1 AND sc.due_date<=? AND r.contact_permission=1
               AND EXISTS (SELECT 1 FROM screening_program p WHERE p.case_id=sc.id)
               AND NOT EXISTS (SELECT 1 FROM outreach o WHERE o.case_id=sc.id)"""
    rows = _referrals(c, now, where, (now.date().isoformat(),))
    return sorted(rows, key=lambda row: (-_score(row, now)["priority"], row["due_date"], row["id"]))[:20]


def change_learning_permission(c, resident_id, before, after):
    # At opt-in, exclude all choices already on file. New bookings from app, clinic or voice
    # are eligible without having to copy health records or intercept individual booking APIs.
    if not after:
        c.execute("DELETE FROM prior_bookings_at_consent WHERE resident_id=?", (resident_id,))
    elif not before:
        c.execute("""INSERT INTO prior_bookings_at_consent (booking_id,resident_id)
                     SELECT b.id,sc.resident_id FROM bookings b JOIN cases sc ON sc.id=b.case_id
                     WHERE sc.resident_id=? ON CONFLICT DO NOTHING""", (resident_id,))


def attendance_patterns(c, resident_id):
    rows = c.execute("""SELECT s.kind,s.start_local,b.status,sr.kind AS support_kind,sr.status AS support_status
                        FROM cases sc JOIN bookings b ON b.case_id=sc.id JOIN slots s ON s.id=b.slot_id
                        LEFT JOIN support_requests sr ON sr.booking_id=b.id
                        JOIN care_permissions cp ON cp.resident_id=sc.resident_id AND cp.allow_learning=1
                        WHERE sc.resident_id=? AND b.status IN ('attended','missed')
                        AND NOT EXISTS (SELECT 1 FROM prior_bookings_at_consent old WHERE old.booking_id=b.id)""",
                     (resident_id,)).fetchall()
    counts = {}
    for row in rows:
        ride = bool(row["support_kind"] and row["support_status"] in ("confirmed", "fulfilled",
                    "cancelled", "ride_confirmed", "ride_requested", "metro_plan_sent"))
        key = (row["kind"], int(row["start_local"][11:13]) >= 16, ride)
        attended, total = counts.get(key, (0, 0))
        counts[key] = (attended + int(row["status"] == "attended"), total + 1)
    # Shrink sparse observations toward neutral. Explicit feasibility and accessibility always come first.
    return {key: (attended + 1) / (total + 2) for key, (attended, total) in counts.items()}
