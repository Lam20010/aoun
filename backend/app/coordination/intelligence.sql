CREATE TABLE IF NOT EXISTS care_permissions (
    resident_id TEXT PRIMARY KEY REFERENCES residents(id),
    allow_history INTEGER NOT NULL CHECK (allow_history IN (0, 1)),
    allow_learning INTEGER NOT NULL CHECK (allow_learning IN (0, 1)),
    allow_model INTEGER NOT NULL CHECK (allow_model IN (0, 1)),
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS referral_review (
    case_id TEXT PRIMARY KEY REFERENCES cases(id),
    priority TEXT NOT NULL CHECK (priority IN ('routine','expedited'))
);
CREATE TABLE IF NOT EXISTS prior_bookings_at_consent (
    booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
    resident_id TEXT NOT NULL REFERENCES residents(id)
);
CREATE INDEX IF NOT EXISTS prior_bookings_at_consent_resident ON prior_bookings_at_consent(resident_id);
CREATE TABLE IF NOT EXISTS impact_studies (
    campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
    control_district TEXT,
    baseline_at TEXT NOT NULL,
    approved_at TEXT NOT NULL,
    end_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS impact_members (
    campaign_id TEXT NOT NULL REFERENCES impact_studies(campaign_id),
    case_id TEXT NOT NULL REFERENCES cases(id),
    arm TEXT NOT NULL CHECK (arm IN ('local','comparison')),
    PRIMARY KEY (campaign_id,case_id)
);
CREATE TABLE IF NOT EXISTS campaign_partners (
    district TEXT NOT NULL,
    kind TEXT NOT NULL,
    minutes INTEGER NOT NULL CHECK (minutes>=0),
    hour INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 18),
    days_left INTEGER NOT NULL CHECK (days_left>=0),
    name TEXT NOT NULL,
    PRIMARY KEY (district,kind)
);
CREATE TABLE IF NOT EXISTS ride_inventory (
    district TEXT PRIMARY KEY,
    remaining INTEGER NOT NULL CHECK (remaining>=0)
);
CREATE TABLE IF NOT EXISTS ride_grants (
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    slot_id TEXT NOT NULL REFERENCES slots(id),
    allocated INTEGER NOT NULL CHECK (allocated>=0),
    remaining INTEGER NOT NULL CHECK (remaining>=0 AND remaining<=allocated),
    PRIMARY KEY (campaign_id,slot_id)
);
CREATE TABLE IF NOT EXISTS ride_usage (
    booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
    campaign_id TEXT NOT NULL,
    slot_id TEXT NOT NULL,
    FOREIGN KEY (campaign_id,slot_id) REFERENCES ride_grants(campaign_id,slot_id)
);

CREATE TABLE IF NOT EXISTS call_devices (
    resident_id TEXT PRIMARY KEY REFERENCES residents(id),
    token_hash TEXT NOT NULL UNIQUE,
    token_enc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS call_alerts (
    id TEXT PRIMARY KEY,
    outreach_id TEXT UNIQUE NOT NULL REFERENCES outreach(id),
    token_hash TEXT NOT NULL,
    status TEXT NOT NULL,
    ticket TEXT
);
CREATE INDEX IF NOT EXISTS pending_call_alerts ON call_alerts(status);

CREATE TABLE IF NOT EXISTS turn_context (
    entity_id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    decision TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_calls (
    call_id TEXT PRIMARY KEY REFERENCES call_sessions(id),
    invitation_id TEXT UNIQUE NOT NULL REFERENCES call_alerts(id),
    location TEXT NOT NULL DEFAULT 'idle'
);

CREATE TABLE IF NOT EXISTS cancelled_campaign_rides (
    booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
    campaign_id TEXT NOT NULL REFERENCES campaigns(id)
);

CREATE TABLE IF NOT EXISTS recovery_campaigns (
    booking_id TEXT NOT NULL REFERENCES bookings(id),
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    prior_booking_id TEXT NOT NULL REFERENCES bookings(id),
    PRIMARY KEY (booking_id,campaign_id)
);
CREATE INDEX IF NOT EXISTS recovery_by_campaign ON recovery_campaigns(campaign_id,booking_id);
