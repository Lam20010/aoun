const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

function load(file, deps = {}) {
  const filename = path.resolve(__dirname, '../src', file + '.ts');
  const module = new Module(filename);
  module.require = name => {
    assert.ok(Object.hasOwn(deps, name), 'unexpected dependency ' + name);
    return deps[name];
  };
  module._compile(ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  return module.exports;
}

const turns = load('voice/turns');
const screening = load('voice/screeningConversation');
const i18n = { tx: (l, ar, en) => l === 'ar' ? ar : en, langInfo: () => ({ speech: 'ar-SA', locale: 'en-GB' }), when: iso => iso, t: (_, key, vars) => vars ? key + ' ' + vars.t : key };
const tick = () => new Promise(resolve => setImmediate(resolve));

function bookingFixture(transportSearch, alreadyBooked = false, playback = async () => {}) {
  const actions = [], spoken = [], events = {};
  const slot = { id: 'evening', center_ar: 'مركز تجريبي', iso: '2099-03-09T18:00:00+03:00', remaining: 1, cost: { free: true } };
  const api = {
    plan: async () => { actions.push('plan'); return alreadyBooked ? { confirmed: true, slot } : {}; },
    slots: async () => { actions.push('search'); return { slots: [slot] }; },
    careOffers: async () => ({ options: [{ slot_id: slot.id, offer_id: 'with-ride', ride: true }] }),
    confirmOffer: async id => { actions.push(id); return { status: 'confirmed' }; },
    book: async id => { actions.push(id); return { confirmed: true, slot }; },
  };
  const nativeCallAudio = {
    listen: async () => true, pauseListener: async () => {}, stopListener: async () => {},
    addListener: (key, handler) => { events[key] = handler; return { remove: () => delete events[key] }; },
  };
  const { phoneBooking } = load('voice/phoneBooking', {
    './turns': turns, './screeningConversation': screening,
    './NativeVoiceCall': { nativeCallAudio }, '../i18n': i18n, '../api': { api, refresh: async () => {} },
    '../store': { useApp: { getState: () => ({ set() {} }) } },
    '../tools/app': { stopPhoneSpeech: async () => {}, speakOnPhone: async text => { spoken.push(text); await playback(text); } },
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
  });
  let endings = 0;
  const call = phoneBooking({ id: 'rehearsal', lang: 'ar', male: false, transportSearch, current: () => true,
    speaking() {}, message() {}, inputIssue() {}, showPlan() {}, ended() { endings++; } });
  return { call, spoken, actions, endings: () => endings, async say(text) {
    events.command({ id: 'rehearsal', text }); await tick(); return spoken.at(-1);
  } };
}

test('judges’ transport scenario uses three separate decisions and books exactly once', async () => {
  const { call, say, actions, spoken, endings } = bookingFixture();
  await call.start();
  assert.match(spoken[0], /معك رفيدة من عون.*يناسبك/);
  assert.match(turns.normalized(await say('إيه')), /متي اخر مره/);
  assert.match(turns.normalized(await say('من زمان')), /وش اللي صعب عليك/);
  assert.match(await say('ما عندي أحد يوصلني بعد الدوام'), /المشوار.*توصيل؟/);
  assert.deepEqual(actions, []);
  assert.match(await say('إيه شوفي'), /18:00.*توصيل.*أكّد/);
  assert.deepEqual(actions, ['plan', 'search', 'plan']);
  assert.match(await say('ما سمعت'), /ما سمعت موافقتك/);
  assert.equal(actions.includes('with-ride'), false);
  assert.match(turns.normalized(await say('أكدييي الموعد')), /تاكد موعدك.*التوصيل/);
  assert.equal(endings(), 1);
  await say('أكدي');
  assert.equal(actions.filter(x => x === 'with-ride').length, 1);
  call.end();
});

test('recent screening or declining closes scheduling even after another yes', async () => {
  for (const [answer, expected] of [['سويته الشهر الماضي', /دامك سويت الفحص/], ['لا شكرا', /راحتك/]]) {
    const { call, say, actions } = bookingFixture(); await call.start(); await say('إيه');
    assert.match(await say(answer), expected); await say('إيه'); await say('المساء');
    assert.deepEqual(actions, []); call.end();
  }
});

test('a concern in the history answer is acknowledged immediately and a time preference alone cannot give consent', async () => {
  const { call, say, actions } = bookingFixture(); await call.start(); await say('تمام');
  assert.match(await say('أول مرة وأخاف من النتيجة'), /قلقك.*ودّك/);
  await say('المساء'); assert.deepEqual(actions, []);
  assert.match(await say('لا'), /راحتك/); assert.deepEqual(actions, []); call.end();
});

test('wake acknowledgment, silent navigation, and read just the requested field', async () => {
  const spoken = [], opened = [], reads = [];
  const { assistantInput } = load('voice/assistantInput', {
    '../i18n': i18n, './turns': turns, '../tools/app': { speakOnPhone: async t => spoken.push(t) },
    '../tools': { toolsFor: () => ({ open_screen: async p => opened.push(p.screen), read_screen: async p => { reads.push(p); return 'done'; } }) },
  });
  const handler = assistantInput({ lang:'ar', male:false, explicit:false, context:{isCurrent:()=>true,setMicMuted(){}},
    show(){}, volume(){}, speaking(){}, listening(){} });
  handler.receive('متى موعدي', false); await tick(); assert.deepEqual(reads, []);
  handler.receive('يا رفيدة', false); await tick();
  assert.deepEqual(spoken, ['سم، كيف أقدر أخدمك؟']);
  handler.receive('افتحي مواعيدي', false); await tick(); assert.deepEqual(opened, ['appointments']);
  assert.equal(reads.length, 0); assert.equal(spoken.length, 1);
  handler.receive('افتحي مواعيدي واقري لي متى موعدي', false); await tick();
  assert.deepEqual(reads.pop(), { what:'appointments', detail:'time' });
  handler.receive('وين موعدي', false); await tick(); assert.equal(reads.pop().detail, 'place');
  handler.receive('متى تمرني السيارة', false); await tick(); assert.equal(reads.pop().detail, 'pickup');
  handler.receive('اقريها لي', false); await tick(); assert.equal(reads.pop().what, 'screen');
  handler.close();
});

test('appointment time, location, latest result and latest clinician message stay isolated', async () => {
  const plan = { confirmed: true, slot: { iso: '2099-03-09T18:00:00+03:00', center_en:'Test Center', doctor:{ name_en:'Other detail' } } };
  const api = {
    records: async () => ({ records: [
      { kind:'lab', taken_at:'2025-01-01', title_en:'Old result' }, { kind:'lab',taken_at:'2026-05-01',title_en:'Latest result',value:'12',unit:'u' },
      { kind:'diagnosis',taken_at:'2026-06-01',title_en:'Different diagnosis' }], notes:[{body:'Unrelated note'}], referrals:[] }),
    messages: async () => ({ doctors:[], messages:[{sender:'doctor',body:'Old message'},{sender:'doctor',body:'Latest message'},{sender:'patient',body:'Patient reply'}] }),
  };
  const planHelpers = load('data/plan', { 'react-native':{}, '../ui/Icon':{ ICON:{} }, '../i18n':i18n });
  const { linesFor } = load('tools/readAloud',{ '../data/plan':planHelpers, '../voice/turns':turns, '../i18n':i18n,'../store':{useApp:{getState:()=>({plan})}}, '../api':{api} });
  assert.doesNotMatch((await linesFor('appointments','en','time')).join(' '), /Test Center|Other detail/);
  assert.match((await linesFor('appointments','en','place')).join(' '), /Test Center/);
  assert.doesNotMatch((await linesFor('appointments','en','place')).join(' '), /18:00|March/);
  assert.match((await linesFor('appointments','en','pickup')).join(' '), /no confirmed pickup/);
  plan.ride = { mode:'car', pickup_minutes:30 };
  assert.match((await linesFor('appointments','en','pickup')).join(' '), /^rideCar 17:30$/);
  const result = (await linesFor('results','en')).join(' ');
  assert.match(result, /Latest result/); assert.doesNotMatch(result,/Old result|diagnosis|Unrelated/);
  assert.match((await linesFor('results','en',undefined,'old')).join(' '), /Old result/);
  assert.doesNotMatch((await linesFor('results','en',undefined,'nonexistent')).join(' '), /Latest result|Old result/);
  const message = (await linesFor('messages','en')).join(' ');
  assert.match(message,/Latest message/); assert.doesNotMatch(message,/Old message|Patient reply/);
});

test('the native ride handoff uses the patient inventory and shows an existing booking without creating a duplicate', async () => {
  const existing = bookingFixture({period:'evening'}, true);
  await existing.call.start();
  assert.match(existing.spoken.at(-1), /مؤكّد بالفعل/);
  assert.deepEqual(existing.actions, ['plan']);
  existing.call.end();
  const fresh = bookingFixture({period:'evening'});
  await fresh.call.start();
  assert.match(fresh.spoken.at(-1), /توصيل.*أكّد/);
  assert.equal(fresh.actions.includes('with-ride'), false);
  await fresh.say('أكدي');
  assert.equal(fresh.actions.filter(x => x === 'with-ride').length, 1);
  fresh.call.end();
});

test('a nearby center, an optional reason and spoken alternatives do not look like screening or appointment choices', () => {
  let flow = new screening.ScreeningConversation(ar => ar, false);
  const react = text => {
    const words = turns.normalized(text);
    const {yes, no, stop} = screening.screeningAnswer(words);
    return flow.reply(words, yes, no, stop);
  };
  react('إيه'); assert.doesNotMatch(react('ما فيه مركز قريب'), /دامك سويت/);
  flow = new screening.ScreeningConversation(ar => ar, false);
  react('إيه'); react('من زمان'); assert.match(react('ما أبي أتكلم عن السبب'), /القرار لك/);
  assert.equal(turns.captionParts('وش اللي صعّب عليك أو أخّرك عن الفحص؟').filter(x=>x.bullet).length, 0);
  assert.equal(turns.navigationIntent('اقري لي نتيجة السكر').subject,'السكر');
});

test('an explicitly typed booking confirmation can interrupt the first ride-offer readout', async () => {
  let finishReading;
  const holdFirst = new Promise(resolve => { finishReading = resolve; });
  let first = true;
  const f = bookingFixture({period:'evening'}, false, () => {
    if (first) { first = false; return holdFirst; }
  });
  const starting = f.call.start();
  await tick();
  assert.match(f.spoken.at(-1), /أكّد/);
  f.call.send('أكدي الموعد'); await tick();
  assert.equal(f.actions.filter(x => x === 'with-ride').length, 1);
  finishReading(); await starting; f.call.end();
});
