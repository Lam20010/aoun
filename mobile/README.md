# عون — تطبيق الجوال

Native React Native app (Expo) with the same design as the prototype, and the live ElevenLabs agents:
the booking call (رُفيدة / رفيد) and the in-app assistant («يا رفيدة»).

## Layout (a companion to Sehhaty)

Four tabs, like Sehhaty but simpler:
- **الرئيسية:** a navy header with a greeting, quick actions and the agent inline. You can type or talk to it, tap a suggestion that fits where you are in your plan, and see its last reply right there. Below that are your next visit, your plan progress, your care team (your doctor and your voice assistant), what's new in your district, and awareness.
- **مواعيدي:** upcoming and previous visits.
- **عافيتي:** walking minutes, the district challenge, «حيّ عون», «وقت الإبرة؟» and awareness.
- **ملفي:** your Sehhaty identity (masked), care plan, record, medicines, results, messages, family and settings.

The agent's floating bar shows on every tab except home, where the agent sits at the top instead.

## Structure

```
app/                     screens (expo-router: the file name is the route)
  incoming.tsx           Aoun's incoming call
  call.tsx               the call with the booking agent
  (tabs)/home.tsx        home: appointment card (time, center, doctor, clinic, trip), my care
  (tabs)/notebook.tsx    health notebook: screenings due/done, results and doctor notes, preferences
  (tabs)/meds.tsx        medicines and vitamins from the doctor, with reminders on the phone
  plan.tsx               the whole visit: doctor and clinic, map, Google Maps, Uber, metro, Darb, steps, change/cancel
  booking.tsx            open times by day and district, female-doctor filter, book or move
  record.tsx             health record from every hospital, clinic and lab; files; referrals; who opened it
  messages.tsx           private messages with the doctor
  family.tsx             family history (fixed codes), recommended screenings, warning signs
  map.tsx settings.tsx soon.tsx
src/
  agents/                one file per agent + index.ts (the registry)
  tools/                 client tools the agents can run on the phone
  voice/AgentSession.tsx one live agent at a time, shared by every screen
  api.ts                 the Aoun server (patient token, plan, booking, record, medicines, messages)
  notify.ts              local reminders: medicines at their times, the appointment the day before
  ui/PlanMap.tsx         Apple Maps on iPhone, Google Maps on Android (needs GOOGLE_MAPS_API_KEY)
  store.ts i18n.ts theme.ts data/ ui/
```

## Add a new agent

1. Create the agent in ElevenLabs (public, no secret key in the app).
2. Add `src/agents/<name>.ts`:
   ```ts
   export const nurseLine: AgentDef = {
     key: 'nurse-line',
     mode: 'call',                     // 'call' = call screen, 'assistant' = inside the app
     personas: { f: { name: 'رُفيدة', agentId: 'agent_…', avatar: require('../../assets/avatars/rufaida.png') },
                 m: { name: 'رفيد',  agentId: 'agent_…', avatar: require('../../assets/avatars/rafeed.png') } },
     clientTools: ['open_screen', 'read_screen'],   // any names from src/tools
     serverSession: false,             // true if it uses the server's webhook tools
   };
   ```
3. List it in `src/agents/index.ts`.
4. Start it from any screen: `useAgentSession().start('nurse-line')`.

A new client tool is one function in `src/tools/` (it receives the agent's parameters and can mute the mic,
end the session or hand over to another agent). Then add the same tool to the agent in ElevenLabs.

## Run it on a phone

The voice agents use native WebRTC, so the app needs a development build (Expo Go is not enough).
No Mac is needed: Expo builds it in the cloud.

```
cd mobile
npm install
npx eas-cli login
npx eas-cli device:create                                # iPhone only: register your phone
npx eas-cli build -p ios --profile development           # or: -p android
npx expo start --dev-client --tunnel                      # then open the installed app and scan the QR
```

- iPhone builds need an Apple Developer account. Android builds are free (`--profile preview` gives an APK).
- `npm run typecheck` checks the code.

## Languages

The app follows the language the person speaks (Arabic, English, Urdu, Hindi, Bengali, Filipino, Indonesian):
in a call or with the assistant it switches as soon as they speak another language, and the plan, booking text and
every screen follow. They can also pick it in settings. Arabic and Urdu read right to left.

## Maps and getting there

- iPhone: Apple Maps inside the app, no key needed.
- Android: set `GOOGLE_MAPS_API_KEY` when building (`app.config.js` adds it); without it the app shows a drawn map.
- Buttons open Google Maps directions (car, metro), Uber with the center already set as the drop-off, and the Darb app
  (Darb has no public link to a route, so it opens the store page).

## Screens from the presentation

- **Welcome**: the account comes ready from Sehhaty (masked ID and mobile), then Aoun calls.
- **Home**: «هلا يا …» over the neighbourhood scene, the visit card, a ride card, news from the Ministry for the district, and «رعايتي».
- **«حيّ عون»** (`app/game.tsx`): help neighbours, quick activities, coins, build and upgrade the district, daily tasks (one is real: confirming the visit). Kept on the server so it follows the person.
- **«وقت الإبرة؟»**: the same game in a 40-second calm mode.
- **«ممشى الحي»** (`app/walk.tsx`): the walkway route, a 30-minute walk timer, and this week's minutes (only minutes are saved).
- **«خطة الرعاية»** (`app/care.tsx`): from booking to result.
- **«شكل رفيدة»** (`app/avatar.tsx`): hair or hijab, ghutra or shemagh, beard, skin, expression, glasses and colours.
- **«أنا معك»** (`app/assistant.tsx`): everything the assistant can open; tap the assistant's face on the bar.
- **«رسائل عون»** (`app/inbox.tsx`): what the 2.0 follow-up agent delivered: invitations, Ministry campaigns in the district, reminders, and a new invitation after a missed visit. Each message leads to the next step.
- **Services** like Sehhaty, from the grid on home: «القراءات الحيوية» (`app/vitals.tsx`: blood pressure, sugar, weight with BMI, waist; add a reading; the server flags it against common adult ranges and a very high blood pressure tells the person to call 997), «اللقاحات» (`app/vaccines.tsx`: due now, book at the health center, record), «استشارة مرئية» (`app/consult.tsx`: free video visit with a doctor of the person's center), «الإجازات والتقارير» (`app/leaves.tsx`).
- **Look:** the logo files are `assets/logo-light.png` (blue) and `assets/logo-dark.png` (white); `src/theme.ts` holds both colour sets and `themed()` rebuilds style sheets per theme. The font is IBM Plex Sans Arabic (`@expo-google-fonts/ibm-plex-sans-arabic`); Hindi and Bengali use the phone's font. Words for the new screens are in `src/i18n.extra.ts` in all 7 languages.
- **«رتّبي موعدك»** (`app/offers.tsx`): the person picks a reason and what helps; the server's behavioral and resource agents return up to three real times (never the one just missed). Nothing is booked until the person confirms. Preferences are saved only with «احفظي تفضيلاتي», and Settings shows them and erases them.

## Home, booking and the assistant

- **Home** starts with «توعية» (short awareness cards, the person's own screening first), then «جديد في حيّك» (health events near home from the server: a mammography truck in the park, free checks after Friday prayer, a group walk, the flu campaign, and whatever the Ministry approved), then one line showing how far the plan has come.
- **Booking** loads every open time in the city once (health centers, Ministry hospitals, mobile clinics, home visits, private clinics and hospitals) and filters on the phone: area, type of place, a specific place, time of day, days, cost (free / covered by insurance), woman doctor, wheelchair access, and sort by soonest, nearest or cheapest. Quick chips cover the common ones.
- **Calls from Rufaida** can be turned off in Settings. The server then never calls the person (`contact_permission = 0`); the app and the in-app assistant still work.
- **Reading aloud**: the assistant's `read_screen` takes `what` (screen, plan, results, diagnoses, messages, medicines, record, everything). The phone loads that data itself and reads it with its own voice; the agent never receives it.

## Sehhaty and cost

The app shows the Sehhaty account (masked ID, insurance) in Settings, with a demo switcher between four profiles. Each slot and the plan show the cost: free through Sehhaty, or the private price, what insurance pays and what you pay. See the backend README for the rules.

## Privacy

- No API keys in the app.
- Nothing personal is sent to the agents.
- `read_screen` reads with the phone's own voice.
- Location is sent once to the Aoun server, which keeps only the distance.
- Only settings and the booked plan are saved on the phone. Calls are not saved.
- The phone keeps one random token for the person in secure storage; no name, ID or phone number is in the app.
- Medicine and appointment reminders use local notifications. Optional incoming screening calls use encrypted Expo push tokens registered by the patient in Settings.
- Report files open through a one-time link that works for 5 minutes.
