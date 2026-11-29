-- Sehhaty-style services in the Aoun app: vital signs, vaccinations, video consultations, sick leaves.
CREATE TABLE IF NOT EXISTS vitals (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    kind TEXT NOT NULL CHECK (kind IN ('bp','glucose','weight','waist')),
    v1 REAL NOT NULL,                    -- systolic, mg/dL, kg or cm
    v2 REAL,                             -- diastolic, or height in cm for weight
    context TEXT,                        -- glucose: fasting | random
    taken_at TEXT NOT NULL,
    source TEXT NOT NULL                 -- me | clinic
);
CREATE INDEX IF NOT EXISTS vitals_person ON vitals(resident_id, kind, taken_at);
CREATE TABLE IF NOT EXISTS vaccines (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    code TEXT NOT NULL,
    dose INTEGER NOT NULL,
    given_at TEXT NOT NULL,
    facility_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vaccine_bookings (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    code TEXT NOT NULL,
    facility_id TEXT NOT NULL,
    start_local TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('booked','cancelled','given')),
    sehhaty_ref TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS consults (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    doctor_id TEXT NOT NULL,
    start_local TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('booked','cancelled','done')),
    sehhaty_ref TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_consult_per_doctor_time ON consults(doctor_id, start_local) WHERE status = 'booked';
CREATE TABLE IF NOT EXISTS sick_leaves (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    facility_id TEXT NOT NULL,
    doctor_ar TEXT NOT NULL,
    doctor_en TEXT NOT NULL,
    start_date TEXT NOT NULL,
    days INTEGER NOT NULL,
    ref TEXT NOT NULL
);
