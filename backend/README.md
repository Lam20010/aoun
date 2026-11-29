# عون 2.0 backend

The pilot follows a screening referral from outreach to a clinic-verified visit. The patient app, Rufaydah’s voice tools, the clinician portal and the Ministry board use the same case, booking and capacity records.

## Rehearse the two judging scenarios

From the repository root, run these commands with Python 3.12.

```sh
cd backend
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python rehearse.py
python -m pytest -q
```

The rehearsal uses a temporary SQLite database and simulated providers. It exercises the FastAPI handlers, moves the demo clock to each appointment and prints the results. You can rerun it without resetting an existing database or configuring a provider credential.

| Scenario | What to look for |
|---|---|
| Al-Yarmouk | The city agent counts 780 overdue referrals and 360 available pilot places. The resource agent compares mobile, extended-hour, community, workplace and transport options under the same budget, staffing, travel and mobile-unit constraints. The Ministry’s approval creates 180 bookable places across three evenings and queues invitations. |
| Resident #1042 | The resident receives an invitation, asks for an evening appointment with a ride, and approves a specific offer. A missed visit triggers another invitation. The resident accepts a different slot. The clinic reports completion and the Ministry count increases by one. |

Projected bookings and verified completions appear separately. A missed appointment and its replacement count as two visits and one completed screening. All population, capacity, costs, travel times and attendance in the rehearsal are synthetic.

## Coordination and permissions

| Component | Behavior and entry point |
|---|---|
| Orchestrator | Every ten seconds, reads due referrals, diagnoses district gaps, monitors campaigns, and delivers pending work. Pending jobs survive a restart. An operator can run the same cycle immediately with `POST /v2/operations/tick`. |
| Eligibility | Reads due dates and flags supplied by the simulated Sehhaty referral feed. Queues contact only for an open, due case with current outreach permission. |
| Behavioral | Uses the resident’s stated barrier and preferences for the visit. Explicit permission saves preferences across visits. `DELETE /v2/patient/memory` forgets them. With permission, the attendance pattern for the venue, time band and arranged ride informs the next search. Miss recovery excludes the previous missed slot. |
| City intelligence | Aggregates enrolled cases by district. Cohorts under 50 and reported barrier categories under 50 are suppressed in the program summary. At five or more observed campaign outcomes, a miss rate of 25% or higher triggers a review and a new proposal when feasible. |
| Resources | Ranks compatible slots for the patient and the existing voice tools. For campaigns it compares mobile clinics, longer clinic hours and community-center screening. It ranks feasible options by estimated bookings and then by cost. The estimate uses synthetic barrier counts and an explicit assumption in `campaigns.py`. |
| Follow-up | Delivers invitations and reminders to the simulated patient inbox. Consent and case status are checked again at delivery. Clinic events are deduplicated. Completion closes the case, and a missed visit asks the resident to choose again. |

The Behavioral agent can interpret a resident’s Arabic or English message through a structured Anthropic tool call. Scheduling, eligibility, allocation, staff approval and clinic completion use transaction-backed decisions. The Resource agent can allocate capacity at registered workplace, university, residential or community sites, extend hours, deploy a mobile unit, or fund rides to existing appointments. A nurse can view and resolve requested callbacks.

The rehearsal also follows two synthetic populations across matched observation windows. Clinic receipts move Al-Yarmouk from 45/900 to 90/900 completed screenings while Qurtubah remains at 9/180. The adjusted change is +5 percentage points in this fixture. The report returns an observation status for an immature window, a missing baseline or an overlapping campaign. This observational estimate depends on the available comparison district.

## The Ministry coordination room

The board has a tab called **غرفة التنسيق** (coordination room) at `/ministry/board`. It shows the orchestrator and the five agents working on live data:

- **The agents.** One card per agent, in the order a referral meets them, with its decisions over the last 30 days and when it last acted. The orchestrator card counts cycles since the server started. Decisions about individual referrals are only counted, and counts from 1 to 4 show as «<5».
- **District gaps.** For each pilot district: enrolled, overdue, contactable, open places, the gap, booked and clinic-verified completions. Districts under 50 enrolled are hidden.
- **Limits and resources.** Budget, staff shifts, days and maximum travel time for a new comparison, plus the pilot's remaining budget, shifts and mobile-clinic days. «أعد المقارنة بالحدود» asks the resource agent to compare again under those limits and replaces the waiting draft.
- **Proposals.** Every option the resource agent compared: places, days, cost, shifts, travel time, expected bookings and SAR per booking, best first, each with its own approve button.
- **Campaigns.** Invitations delivered, then confirmed, attended, missed and cancelled bookings. The miss rate is shown against the 25% line, along with the city agent's next step: keep monitoring, or review and re-plan (the new draft then appears above). Impact shows before and after rates for the district and its comparison district, and the difference in differences, or the reason no estimate is available yet.
- **Follow-up and log.** What the follow-up agent delivered, is holding or cancelled, by message type. A log lists every campaign-level decision with the agent that made it.

**Demo controls (`AOUN_DEMO_MODE=1` only).** «قدّم ساعة العرض يومًا» moves the demo clock forward a day and runs a cycle. On an active campaign, «محاكاة الحملة» plays the campaign through:
1. Fictional residents answer the invitations through the same behavioral and resource agents the app uses (70% accept).
2. The clinic reports synthetic attendance (20% missed, or 40% with the high-miss button).
3. The clock walks through the reminders and visits, and then past the observation window.

People holding the app are never booked by the simulation. Moving the clock forward cannot be undone until the server restarts.

| Route | Who | What |
|---|---|---|
| `GET /v2/ministry/command` | Ministry staff | Everything the coordination tab shows, in one read |
| `POST /v2/ministry/command/tick` | Ministry staff | Run the coordination cycle now |
| `POST /v2/ministry/demo/simulate` | Ministry staff, demo mode | `{campaign_id, acceptance?, miss_rate?, close_window?}` |
| `POST /v2/ministry/demo/clock?hours=24` | Ministry staff, demo mode | Move the demo clock forward and run a cycle |
| `GET /v2/patient/journey` | Patient | Where the referral stands: `due`, `invited`, `booked`, `missed`, `completed`, with the current and last visit (including the ride) |
| `GET /v2/patient/memory` | Patient | The preferences the behavioral agent keeps, if allowed |

### Sehhaty-style services (`app/services.py`)

| Route | What |
|---|---|
| `GET/POST /patient/vitals` | Readings of blood pressure, sugar (fasting or random), weight (BMI from the last height) and waist, each flagged against common adult ranges; values out of range are refused |
| `GET /patient/vaccines`, `POST /patient/vaccines/book`, `POST /patient/vaccines/bookings/{id}/cancel` | Record, what is due, and the next free morning time at the person's health center |
| `GET/POST /patient/consults`, `POST /patient/consults/{id}/cancel` | Free video visits with the doctors of the person's center; one open visit at a time; a taken time is never offered twice |
| `GET /patient/leaves` | Sick leaves. Medical reports come from `/patient/records` |

Each demo person gets invented readings, doses and a sick leave when created.

### The clinic side (doctor portal → «العيادة»)

| Route | Who | What |
|---|---|---|
| `GET /doctor/api/clinic/visits` | Doctor session | Visits at the doctor's center from two days back to a week ahead: alias, time, place, ride, status, priority |
| `POST /doctor/api/clinic/visits/{booking}/outcome` | Doctor session | `{"outcome": "completed" \| "missed"}` from 15 minutes before the visit. Same follow-up path as `/v2/clinic/events`, then a cycle runs so a rebooking invitation reaches the app at once |
| `GET /doctor/api/clinic/callbacks` | Doctor session | Pending nurse-callback requests in the center's district (alias, masked phone, language) |
| `POST /doctor/api/clinic/callbacks/{task}` | Doctor session | `{"outcome": "reached"}` closes it; `"no_answer"` tries again in two hours |

Staff see an alias, never a name or ID, and only for their own center. Opening the health record still requires the person's booking with that doctor. Priority uses the existing `PUT /v2/doctor/residents/{rid}/referrals/{case}/priority`.

A demo person created by `POST /patient/demo` is reviewed by the eligibility agent at once, as a fresh referral from Sehhaty would be, so their invitation arrives on the next cycle.

`GET /v2/patient/inbox` now says what each message is about: the campaign (type, days, hours, still active) or the visit (time, center, status).

The synthetic cohort is enrolled 30 days before the demo clock, so a campaign approved on day one has a baseline window for the impact estimate.

### Configure connected features

Supply `ANTHROPIC_API_KEY` and a tool-capable `AOUN_REASONING_MODEL` in the server environment. The patient can enable message processing, outreach access to health history and future attendance learning separately in Settings. A search yields real offers. Patients explicitly confirm bookings, callbacks and referral closure. In demo mode, an unconfigured model uses a labelled, limited Arabic/English scheduling vocabulary. The no-key rehearsal exercises this path with a free-text message. Provider errors and unconfigured production calls return HTTP 503. The manual booking flow stays available. The service retains fixed scheduling choices for 15 minutes of conversational context. It does not persist the utterance.

Run `python rehearse.py --live-model` to exercise the patient HTTP flow with one synthetic Arabic request sent to the configured model. The command checks the model’s selected action, evening and transport preferences, and available offers. All bookings and clinic events in this rehearsal use a temporary local database.

For hosted voice, create the `coordinate_turn` webhook from `agents/elevenlabs/tools.json`, configure its destination on your backend and its `X-Aoun-Key` secret, then attach the returned tool ID and the updated prompts to the two booking agents. The tool receives the active provider conversation ID. Offers are bound to that call.

For an incoming call notification use an EAS development or release build with APNs/FCM credentials. Set `EXPO_PUBLIC_EAS_PROJECT_ID` and `AOUN_API_BASE` at build time, and `AOUN_DEVICE_ALERTS_ENABLED=1` on the matching backend. Set `EXPO_ACCESS_TOKEN` if the Expo project uses enhanced push security. Enable calls and register the device in Settings. Answering rechecks the referral and contact consent before opening the microphone and starting a provider conversation. The gateway ticket records acceptance by Expo. Physical receipt and audio require a signed-device rehearsal.

The backend tests use synthetic residents and mock the model and push gateway at their HTTP boundaries. The release workflow runs the care scenarios on PostgreSQL 16 when pushed to GitHub.

## Run the service

Set the existing service secrets shown in `.env.example` plus a separate `AOUN_CLINIC_KEY`. Set `AOUN_DEMO_MODE=1` to load the 1,200-person synthetic cohort. An optional `AOUN_DEMO_NOW` freezes the Riyadh clock for rehearsals. Leave it empty for reminders that advance with real time.

```sh
uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
```

Set `AOUN_DATABASE_URL` to a PostgreSQL database for the deployment. When it is omitted, the service uses `AOUN_DB_PATH` for SQLite. Setup adds coordination tables alongside the existing care records. A PostgreSQL transaction-level advisory lock serializes pilot writes across processes. Multiple API instances can share the same database. Before a larger deployment, measure throughput and replace this pilot-wide lock with row-level locks.

To run the same acceptance cases against PostgreSQL, set `AOUN_TEST_POSTGRES_URL` to a disposable test database and run `python -m pytest -q`. The suite creates an isolated schema per PostgreSQL case. The included GitHub Actions job provisions PostgreSQL 16 for this check.

| Caller | Routes |
|---|---|
| Patient bearer token | `POST /v2/patient/options`, `POST /v2/patient/confirm`, `GET /v2/patient/inbox`, `GET /v2/patient/journey`, `GET`/`DELETE /v2/patient/memory`. The existing `GET /patient/plan` returns the booked slot and ride. |
| Ministry staff session | `GET /v2/ministry/command`, `GET /v2/ministry/districts`, `GET /v2/ministry/campaigns`, `POST /v2/ministry/districts/{district}/proposals`, `POST /v2/ministry/campaigns/{id}/approval`, `GET /v2/ministry/campaigns/{id}`. The existing board can approve the recommended alternative. |
| Clinic credential | `POST /v2/clinic/events` with `X-Clinic-Key`, an event ID, booking ID, and `missed` or `completed`. Results entered by the assigned doctor also close the matching screening. |
| Operations credential | `POST /v2/demo/1042` issues a synthetic patient token in demo mode. `POST /v2/operations/cases/{id}/review` and `GET /v2/operations/trace/{id}` expose individual decisions to authorized operators. |

## Existing voice and interface routes

| Route | Who calls it | What it does |
|---|---|---|
| `POST /tools/get_appointment` | Voice agent | Reads the appointment held for this person when the call started |
| `POST /tools/confirm_booking` | Voice agent | Confirms the held appointment or a chosen alternative, once, in one transaction |
| `POST /tools/record_barrier` | Voice agent | Saves the refusal reason as a fixed code (11 reasons) |
| `POST /tools/send_location_link` | Voice agent | Texts a one-time link to share location (needs Twilio SMS settings) |
| `POST /tools/get_solutions` | Voice agent | Options that remove the reason: a trip, mobile clinic or home test, morning / evening / weekend, female doctor |
| `POST /tools/request_transport` | Voice agent | A car (alone / family / wheelchair, pickup time) or the metro; held until the booking is confirmed |
| `POST /tools/set_preferences` | Voice agent | Wheelchair-ready center, test at home, companion reminders, female doctor (fixed codes) |
| `POST /tools/request_nurse_callback` | Voice agent | Schedules a nurse to call back |
| `POST /tools/opt_out` | Voice agent | Stops all future contact |
| `POST /admin/calls` | Staff / planner | Opens a call session; places the phone call when `dry_run` is false |
| `GET /admin/due_queue` | Staff / planner | Contactable due cases, masked phones |
| `GET /ministry/kpis` | Ministry dashboard | District counts; groups under 50 are hidden |
| `POST /webhooks/elevenlabs/post-call` | ElevenLabs | Marks the call ended; everything else in the payload is discarded |
| `GET/POST /l/{code}` | Resident's phone | One-time location page; only the distance to the nearest center is kept |
| `/patient/*` | The Aoun app | The person's plan, open times with doctor and clinic, booking and moving, health record from every facility, files, doctor notes, medicines, messages, family history, access log, language |
| `GET /f/{code}` | The Aoun app | One-time link (5 minutes) to open one report file |
| `GET /doctor` and `/doctor/api/*` | Screening doctor | Doctor portal: today's appointments, the patient's full record, add results, notes, files (PDF/PNG/JPEG, 5 MB), medicines and vitamins with times, messages, referrals |

## The app and the doctor portal

- **Booking with a doctor.** Every center has clinics and fictional doctors (`app/catalog.py`). Open times come from
  the screening's own times plus general center times for 21 days, each with a doctor and room. Booking or moving
  frees the old place in the same transaction. The call agent now says the doctor and clinic and the booking text
  (SMS, if Twilio is set) goes out in the language the person spoke (Arabic, English, Urdu, Hindi, Bengali, Filipino, Indonesian).
- **One record, many places.** Each person has past results and reports from different hospitals, clinics and labs
  (`app/history.py`, synthetic), kept with the person. Aoun results are added to the same record.
- **Who can see it.** A doctor sees a person only if that person has a confirmed or attended booking with them.
  Every opening and every change is written to an access log the person sees in the app.
- **Results.** The doctor enters values; the server works out normal / borderline / high from fixed ranges.
  **Genetic results are never stored** (sickle cell, thalassaemia, G6PD…): the server refuses them, and the doctor sends a
  genetic-counselling referral instead.
- **Medicines and vitamins.** Name, dose, times (HH:MM), days and food; the app schedules daily reminders on the phone.
- **Messages.** A private thread with the person's doctor.
- **Encrypted at rest.** Notes, messages, files, record titles and summaries, and medicine instructions use the same
  Fernet key as phone numbers. Patient and doctor tokens are stored only as SHA-256 hashes.
- **Doctor sign-in.** Each doctor signs in with their doctor ID (D01–D21) and password. Set each password as a PBKDF2 hash in
  `AOUN_DOCTOR_PASSWORDS` (JSON, e.g. `{"D03": "<hash>"}`; make a hash with
  `python -c 'from app.doctor import hash_password; print(hash_password("..."))'`). Doctors without their own hash use
  `AOUN_DOCTOR_CODE`; in demo mode that defaults to `aoun-demo-2026` and the page shows it. Five wrong tries lock an ID for 15 minutes.
- **Portal.** Arabic and English, a notifications panel (new bookings, patient messages, visits in the next 24 hours).
- **Messages in each reader's language.** With `ANTHROPIC_API_KEY` set on the server, a message written in another language
  is shown translated (doctor: Arabic or English; patient: their app language), with "show original". Translations stay in memory
  only. Without the key, messages show as written.

## One platform: the app, the doctor portal and the Ministry board

All three read and write the same server, so a change in one shows in the others:

| Happens in | Shows in |
|---|---|
| The person books, moves or cancels (app or call) | The doctor's list and notifications; the Ministry's district counts and live feed |
| The person tells Rufaida why they have not been screened | The Ministry's "why people don't get screened" chart for that district |
| The doctor enters a result or a referral | The person's record; the Ministry's results and early-detection counts |
| The person logs a walk in «ممشى الحي» | The doctor sees this week's minutes; the Ministry sees district minutes |
| The person helps a neighbour in «حيّ عون» | The Ministry feed (count only) |
| The Ministry approves a mobile clinic or evening hours | New open times in the app and in the call agents' options; doctors of that district get a notification |
| The Ministry approves transport support or a "healthy district" challenge | The agents mention it; the challenge shows on the person's home and in the game |

The Ministry only ever sees counts per district (`activity` table): no person, name, number or condition text.

- Board: `GET /ministry/board` (sign in with a staff ID and `AOUN_MINISTRY_PASSWORD`; in demo mode `aoun-ministry-2026`). Five wrong tries lock for 15 minutes.
- API: `POST /ministry/api/login`, `GET /ministry/api/live`, `GET /ministry/api/insights`, `POST /ministry/api/interventions`, `POST /ministry/api/interventions/{id}/approve`.
- The board page is built from the presentation design: `python board/build.py` (source `board/Ministry.dc.html` + `board/live.js`). The rest of the Kingdom on the map stays the board's simulation; the pilot districts in Riyadh add the live counts.

### صوت الأحياء: why people don't get screened, per district

The tab shows, for each neighbourhood, why people didn't get screened, what got them to book in the end, and what they asked for.

**What each call leaves behind.** Each call by Rufaida or Rafeed leaves only fixed codes, counted per district in `activity`. Nothing is linked to the person, and nothing they said is kept. The codes are:
- answered;
- the one reason they gave (`record_barrier`): transport, work_hours, far, fear, no_need, cost_concern, childcare, language, sooner, already_screened, call_later, mistrust and others;
- what they chose (`resolved`: reason → solution, such as after-work time, ride, mobile clinic, home visit, female doctor, private clinic or same time);
- preferences, ride type and call language;
- booked, opted out and nurse callback.

**What the Ministry board shows.** The board reads all this from `GET /ministry/api/insights?range=week|month|quarter|year` (staff sign-in required). It shows:
- city KPIs;
- the top reasons across Riyadh;
- the reason × district heatmap;
- "what worked" for each reason;
- one card per district, with its funnel, top three reasons, what people asked for, and a suggested intervention you can approve on the spot.

**Small groups are hidden.** Any count from 1 to 4 is returned as `null`, and the board shows it as "<5".

**Demo data.** In demo mode the server seeds 16 weeks of aggregated history for the eight pilot districts, so the board has something to show. It does this only when the table is empty.

## Integrations

- **Google Maps**: set `AOUN_GOOGLE_MAPS_KEY` (server only) and `/patient/route` returns the real route, time and steps (driving, walking, transit incl. the Riyadh Metro). Without it, a straight-line estimate marked `estimate`.
- **Uber**: opens the Uber app with the destination filled in (documented universal link). Booking a ride for someone needs Uber's business API agreement.
- **Careem, Apple Maps**: open with the destination. **Darb**: no public API; transit directions in Google Maps plus the Darb app for tickets.
- **Calendar**: `/patient/calendar/link` gives a one-time `.ics` link with reminders a day and two hours before.
- **Sehhaty**: `app/sehhaty.py` is the one place that talks to Sehhaty. `SimulatedSehhaty` today; a real connection needs an MOH agreement (and Nafath sign-in), then `AOUN_SEHHATY_MODE=live`.

## Sehhaty integration (simulated)

The demo assumes Aoun is linked to Sehhaty. Nothing here calls the real Sehhaty; it behaves the way the integration would:

- **Bookings live in Sehhaty.** Every confirmed booking gets a Sehhaty reference (`SH-` + 8 digits) shown in the plan and the doctor portal.
- **Identity and insurance come from Sehhaty.** The resident row holds the ID type (citizen / resident), only the last 4 digits of the ID, and the insurer, class and expiry. The agent is told never to ask for an ID or insurance; it only hears the cost.
- **Cost is part of the plan.** `catalog.quote()` decides:
  - Health centers, mobile clinics, home visits and video consultations → **free** (MOH primary care booked through Sehhaty).
  - Private clinics (C-NAKHEEL, C-SHIFA) → listed price; with insurance the patient pays the class copay (A 10% up to 50 SAR, B 20% up to 75, C 20% up to 100); without insurance the full price.
- **The agent adapts to Sehhaty's options** through `get_solutions`:
  - `sooner` → the earliest free slot plus the earliest private slot, with its price.
  - `work_hours` → evening/Friday free options first, then a late or Friday private slot.
  - fear / no need / embarrassment → offers a free video consultation first.
  - `cost_concern` → reminds that the visit is free at the health center.
- **Demo profiles** (`citizen`, `citizen_insured`, `resident_insured`, `resident_uninsured`) are switchable from the app settings or `PATCH /patient/sehhaty-profile` (demo mode only).

Insurer names, classes and private prices are invented for the demo.

## The call, step by step

1. "السلام عليكم، معك عون من وزارة الصحة. عساك بخير وصحة؟" The agent introduces itself.
2. Location first: "قبل ما أحجز لك، تسمح لي أشوف موقعك؟" (`send_location_link`), or the district registered in Sehhaty.
3. The nearest appointment (`get_appointment`): "يوم الخميس الساعة أربع ونص العصر، في مركز صحي النسيم القريب منك. يناسبك هالوقت؟"
4. Yes → step 5. "Why?" → a short explanation. No → "وش اللي مصعّبها عليك؟" → `record_barrier` (counted per district for the Ministry) + `get_solutions`:
   - no one to take them → a car (alone / family / wheelchair, pickup 30 or 60 minutes before) or the metro (`request_transport`, held until confirmed)
   - far → the mobile clinic by the mosque, or a test at home
   - the time → early morning, after Maghrib, or the weekend
   - afraid → reassurance; a female doctor is added
5. "Anything to make your day easier?" (`set_preferences`). The companion is added in the app; the agent never asks for names or numbers.
6. The plan is read back, "نأكّدها؟", and only after a clear yes: `confirm_booking`. Then goodbye.

## How privacy and security work

- **ElevenLabs never learns who it is talking to.** Each call is bound on the server to the ElevenLabs conversation id; nothing about the person is passed to the agent. The database stores only the id's SHA-256 hash.
- **The id comes from ElevenLabs, not the model.** Every tool sends `system__conversation_id`, which ElevenLabs fills in itself, so the language model never sees or changes it.
- **Only calls the server started work.** Real calls are bound when placed. In demo mode, a dashboard or web test conversation can claim the newest session staff opened in the last 15 minutes, once.
- **Two keys.** Tools need `X-Aoun-Key`; staff routes need a different `X-Admin-Key`. Both are compared in constant time.
- **Only the held appointment or options offered in this call can be booked.** Confirming twice returns the same booking; two calls racing for the last place give one booking and one "slot taken".
- **Fixed choices, not free text.** Refusal reasons, times and nurse topics are enums. Unknown fields are rejected, and error messages never echo what was sent.
- **Responses carry no names, IDs, phone numbers or conditions.** The screening type stays on the server.
- **Location is used once.** The link works once for 30 minutes; the server keeps only the distance to the nearest center and never stores or logs coordinates or the link code.
- **Phone numbers are encrypted at rest** and decrypted only to place a call. Everywhere else they are masked (`•••••105`).
- **No transcripts are stored.** The post-call webhook checks the HMAC signature and keeps only "this call ended".
- **Logs contain method, path and status only.** API docs are switched off.
- **Ministry sees aggregates only.** Screening-program districts and barrier groups under 50 are hidden. Call-insight cells and agent-decision counts from 1 to 4 show as «<5».

## Run locally

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # fill in the values, then:
set -a; source .env; set +a
uvicorn app.main:create_app --factory --port 8000
python -m pytest -q     # 114 tests
```

## Deploy on Render

1. On render.com: **New + → Blueprint** → pick this repository. `render.yaml` creates the service.
2. When asked, paste `AOUN_WEBHOOK_SECRET` (from the ElevenLabs post-call webhook). Leave the two ElevenLabs phone values empty until you have a phone number.
3. Copy the service URL (for example `https://aoun-voice-tools.onrender.com`) and the generated `AOUN_TOOL_KEY` and `AOUN_ADMIN_KEY` from the Environment tab.

**Before a demo:** the free plan sleeps after 15 minutes idle and the first request then takes about a minute, which is longer than a tool call waits. Open `/health` a minute before you start, or use a paid instance. The free plan also resets the SQLite file on every deploy, which is fine for demo data. For real data, hosting moves to a provider inside Saudi Arabia.

## Try a call from the ElevenLabs page

```bash
curl -X POST "$URL/admin/calls" -H "X-Admin-Key: $AOUN_ADMIN_KEY" \
     -H "content-type: application/json" -d '{"case_id":"C01"}'
```

Then, within 15 minutes, start a test conversation with Rafeed or Rufaida (needs `AOUN_DEMO_MODE=1`). That conversation is bound to case `C01`. Demo cases: `C01`, `C02`, `C03` can be called; `C04` declined contact; `C05` is not due.

## Try the prototype with the real agents (demo mode)

With `AOUN_DEMO_MODE=1`, open `/app` on the server (e.g. https://aoun-voice-tools.onrender.com/app) in
Chrome and allow the microphone:

- Tap **رد** on the incoming call: the real call agent (رُفيدة, or رفيد if the assistant voice is male)
  talks to you. When it asks for your location, the phone's prompt appears on the page; only the
  distance to the nearest center is kept. The booking you make shows on the plan card and the app.
- Open the **عون** app icon, sign in, allow the mic: the in-app assistant listens and can open screens,
  change the text size or language, show the plan on the map, read the notebook aloud on the phone,
  and start the booking call again.

The resident in this demo is invented. `tools/build_app.py` rebuilds `app/static/aoun-app.html` from the
exported prototype page and `tools/live.js`.
