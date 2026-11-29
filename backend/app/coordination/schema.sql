-- The existing case, appointment and patient token are the source of truth across all three interfaces.
CREATE TABLE IF NOT EXISTS screening_program (
    case_id TEXT PRIMARY KEY REFERENCES cases(id),
    enrolled_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS behavior_memory (
    case_id TEXT PRIMARY KEY REFERENCES cases(id),
    barrier TEXT NOT NULL,
    evening INTEGER NOT NULL,
    ride INTEGER NOT NULL,
    step_free INTEGER NOT NULL,
    consent_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    district TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('proposed','active','closed')),
    decision TEXT NOT NULL,
    created_at TEXT NOT NULL,
    approved_by TEXT,
    approved_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_campaign_draft ON campaigns(district) WHERE status='proposed';
CREATE TABLE IF NOT EXISTS campaign_inventory (
    id INTEGER PRIMARY KEY,
    budget_sar INTEGER NOT NULL CHECK (budget_sar >= 0),
    staff_shifts INTEGER NOT NULL CHECK (staff_shifts >= 0),
    mobile_days INTEGER NOT NULL CHECK (mobile_days >= 0)
);
CREATE TABLE IF NOT EXISTS program_slots (
    slot_id TEXT PRIMARY KEY REFERENCES slots(id),
    travel_minutes INTEGER NOT NULL,
    campaign_id TEXT REFERENCES campaigns(id)
);
CREATE TABLE IF NOT EXISTS care_offers (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id),
    slot_id TEXT NOT NULL REFERENCES slots(id),
    ride INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    booking_id TEXT REFERENCES bookings(id)
);
CREATE TABLE IF NOT EXISTS outreach (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id),
    kind TEXT NOT NULL,
    booking_id TEXT REFERENCES bookings(id),
    campaign_id TEXT REFERENCES campaigns(id),
    run_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','delivered','cancelled')),
    delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS due_outreach ON outreach(status,run_at);
CREATE TABLE IF NOT EXISTS clinic_receipts (
    event_id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id),
    outcome TEXT NOT NULL,
    received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS booking_results (
    record_id TEXT PRIMARY KEY REFERENCES records(id),
    booking_id TEXT NOT NULL REFERENCES bookings(id)
);
CREATE INDEX IF NOT EXISTS results_for_booking ON booking_results(booking_id);
CREATE TABLE IF NOT EXISTS agent_trace (
    id TEXT PRIMARY KEY,
    agent TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trace_entity ON agent_trace(entity_id, at);
CREATE TABLE IF NOT EXISTS campaign_reviews (
    campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
    next_proposal TEXT REFERENCES campaigns(id),
    reviewed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS outreach_case ON outreach(case_id);
CREATE INDEX IF NOT EXISTS bookings_case_status ON bookings(case_id,status);
