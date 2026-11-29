"""Matched before/after comparison of clinic-reported screening completion for a fixed referral cohort."""
import json
from datetime import datetime, timedelta

MIN_COHORT = 50


def _population(c, district, at):
    return c.execute("""SELECT p.case_id,p.enrolled_at FROM screening_program p
                        JOIN cases sc ON sc.id=p.case_id JOIN residents r ON r.id=sc.resident_id
                        WHERE r.district=? AND p.enrolled_at<=?""", (district, at.isoformat())).fetchall()


def _rate(c, district, start, end):
    rows = c.execute("""SELECT COUNT(DISTINCT p.case_id) AS n FROM screening_program p
                        JOIN cases sc ON sc.id=p.case_id JOIN residents r ON r.id=sc.resident_id
                        JOIN bookings b ON b.case_id=sc.id JOIN (SELECT booking_id,MIN(received_at) AS received_at FROM clinic_receipts
                                  WHERE outcome='completed' GROUP BY booking_id) e ON e.booking_id=b.id
                        WHERE r.district=? AND p.enrolled_at<=?
                        AND e.received_at>=? AND e.received_at<?""",
                     (district, start.isoformat(), start.isoformat(), end.isoformat())).fetchone()
    return rows["n"]


def freeze(c, campaign_id, district, now, days):
    if c.execute("SELECT 1 FROM impact_studies WHERE campaign_id=?", (campaign_id,)).fetchone():
        return
    # Anchor the two windows at approval, before invitations are delivered.
    # Capacity opens tomorrow. Include the full last service day and a baseline of equal length.
    end = (now + timedelta(days=days+1)).replace(hour=0, minute=0, second=0, microsecond=0)
    baseline = now - (end - now)
    treatment = _population(c, district, baseline)
    choices = []
    if len(treatment) >= MIN_COHORT:
        rate = _rate(c, district, baseline, now) / len(treatment)
        districts = c.execute("""SELECT DISTINCT r.district FROM screening_program p JOIN cases sc ON sc.id=p.case_id
                                 JOIN residents r ON r.id=sc.resident_id WHERE r.district<>?""", (district,)).fetchall()
        for row in districts:
            other = row["district"]
            if c.execute("SELECT 1 FROM campaigns WHERE district=? AND status='active'", (other,)).fetchone():
                continue
            pool = _population(c, other, baseline)
            if len(pool) >= MIN_COHORT:
                pre_rate = _rate(c, other, baseline, now) / len(pool)
                choices.append((abs(rate-pre_rate), abs(len(treatment)-len(pool)), other, pool))
    comparison = min(choices, key=lambda item: item[:3]) if choices else None
    control = comparison[2] if comparison else None
    c.execute("INSERT INTO impact_studies VALUES (?,?,?,?,?)",
              (campaign_id, control, baseline.isoformat(), now.isoformat(), end.isoformat()))
    if comparison:
        c.executemany("INSERT INTO impact_members VALUES (?,?,?)",
                      [(campaign_id, row["case_id"], arm)
                       for arm, members in (("local", treatment), ("comparison", comparison[3])) for row in members])


def report(c, campaign_id, now):
    study = c.execute("SELECT * FROM impact_studies WHERE campaign_id=?", (campaign_id,)).fetchone()
    if not study or not study["control_district"]:
        return {"status": "insufficient_baseline", "change_percentage_points": None}
    if now < datetime.fromisoformat(study["end_at"]):
        return {"status": "observing", "available_at": study["end_at"], "change_percentage_points": None}
    # Exposure to another campaign during either window invalidates the untreated comparison.
    district = c.execute("SELECT district FROM campaigns WHERE id=?", (campaign_id,)).fetchone()["district"]
    others = c.execute("""SELECT district,approved_at,decision FROM campaigns WHERE district IN (?,?)
                          AND id<>? AND approved_at IS NOT NULL AND approved_at<?""",
                       (study["control_district"], district, campaign_id, study["end_at"])).fetchall()
    for row in others:
        selected = json.loads(row["decision"]).get("selected", {})
        if not selected.get("days"):
            return {"status": "campaign_exposure_unknown", "change_percentage_points": None}
        end = (datetime.fromisoformat(row["approved_at"]) + timedelta(days=selected["days"]+1)).replace(
            hour=0, minute=0, second=0, microsecond=0)
        if end > datetime.fromisoformat(study["baseline_at"]):
            reason = "comparison_exposed" if row["district"] == study["control_district"] else "overlapping_local_campaign"
            return {"status": reason, "change_percentage_points": None}
    windows = (("before", study["baseline_at"], study["approved_at"]),
               ("after", study["approved_at"], study["end_at"]))
    rates = {}
    for arm in ("local", "comparison"):
        size = c.execute("SELECT COUNT(*) AS n FROM impact_members WHERE campaign_id=? AND arm=?",
                         (campaign_id, arm)).fetchone()["n"]
        if size < MIN_COHORT:
            return {"status": "insufficient_cohort", "change_percentage_points": None}
        rates[arm] = {}
        for label, start, end in windows:
            n = c.execute("""SELECT COUNT(DISTINCT m.case_id) AS n FROM impact_members m
                             JOIN bookings b ON b.case_id=m.case_id JOIN (SELECT booking_id,MIN(received_at) AS received_at FROM clinic_receipts
                                  WHERE outcome='completed' GROUP BY booking_id) e ON e.booking_id=b.id
                             WHERE m.campaign_id=? AND m.arm=?
                             AND e.received_at>=? AND e.received_at<?""", (campaign_id, arm, start, end)).fetchone()["n"]
            if 0 < n < 5 or 0 < size-n < 5:
                return {"status": "small_cell_suppressed", "change_percentage_points": None}
            rates[arm][label] = n / size
    change = (rates["local"]["after"]-rates["local"]["before"]) - \
        (rates["comparison"]["after"]-rates["comparison"]["before"])
    return {"status": "estimated", "comparison_district": study["control_district"], "rates": rates,
            "change_percentage_points": round(change*100, 2), "method": "observational_difference_in_differences"}
