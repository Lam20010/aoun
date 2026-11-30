import { AppState } from 'react-native';
import { api, refresh } from '../api';
import { langInfo, tx, when, type Lang } from '../i18n';
import { useApp } from '../store';
import { speakOnPhone, stopPhoneSpeech } from '../tools/app';
import type { Slot } from '../types';
import { ScreeningConversation, screeningAnswer, screeningConcern, screeningGreeting } from './screeningConversation';
import { normalized } from './turns';
import type { VoiceControls } from './BookingVoiceRetry';
import { nativeCallAudio } from './NativeVoiceCall';

export type InputIssue = 'permission' | 'unavailable' | null;
type Call = {
  id: string; lang: Lang; male: boolean;
  transportSearch?: { period: 'morning' | 'evening' | 'any' };
  current: () => boolean; message: (who: 'u' | 'a', text: string) => void;
  showPlan: () => void; ended: () => void; speaking: (on: boolean) => void; inputIssue: (issue: InputIssue) => void;
};

// The voice provider can be unreachable even while the patient API is healthy.
// Use the same inventory and booking checks as the manual booking screen.
export function phoneBooking(call: Call): VoiceControls & { start: () => Promise<void> } {
  const audio = nativeCallAudio!;
  const language = langInfo(call.lang);
  const sayIn = (ar: string, en: string) => tx(call.lang, ar, en, call.male);
  const label = (slot: Slot) => [when(slot.iso, language.locale), call.lang === 'ar' ? slot.center_ar : slot.center_en || slot.center_ar,
    slot.cost?.free ? sayIn('مجاني', 'free') : (call.lang === 'ar' ? slot.cost?.say_ar : slot.cost?.say_en)].filter(Boolean).join('، ');
  let closed = false, muted = false, talking = false, pending = false;
  const opening = new ScreeningConversation(sayIn, call.male);
  let phase: 'time' | 'choose' | 'confirm' | 'barrier' | 'ride' | 'declined' | 'done' = 'time';
  let period: 'morning' | 'evening' | 'any' = 'any';
  let withRide = false;
  const rideOffers = new Map<string, string>();
  let offered: Slot[] = [];
  let selected: Slot | undefined;
  let request: AbortController | undefined;
  let turn = 0, listenerGeneration = 0;
  let inputFailed = false;
  let foreground = AppState.currentState !== 'background';
  const alive = () => !closed && call.current();
  const mic = () => call.transportSearch ? Promise.resolve() : audio.pauseListener(call.id, muted || talking || pending).catch(() => {});
  async function say(text: string) {
    if (!alive()) return;
    const sequence = ++turn;
    call.message('a', text);
    if (!foreground) return;
    talking = true; call.speaking(true);
    await mic();
    if (!alive() || sequence !== turn) return;
    try { await speakOnPhone(text.replace(/^• /gm, ''), language.speech); } catch { /* the full caption remains available */ }
    finally { if (alive() && sequence === turn) { talking = false; call.speaking(false); await mic(); } }
  }
  function withdraw() {
    selected = undefined;
    offered = [];
    rideOffers.clear();
  }
  const goodbye = () => sayIn('على راحتك، يعطيك العافية. ما غيّرت شي في مواعيدك.', 'Of course. Your appointments are unchanged. Take care.');
  const offerLabel = (slot: Slot) => label(slot) + (withRide ? sayIn('، مع توصيل', ', with a ride') : '');
  async function propose(slot: Slot, signal: AbortSignal) {
    const plan = await api.plan(signal);
    if (plan.confirmed && plan.slot?.id === slot.id) {
      phase = 'done';
      return sayIn('موعدك مؤكّد في ', 'Your visit is already confirmed for ') + label(slot) + '.';
    }
    selected = slot; phase = 'confirm';
    return offerLabel(slot) + '. ' + (plan.confirmed
      ? sayIn('تبين أغيّر موعدك الحالي لهالموعد؟', 'Shall I move your current visit to this time?')
      : sayIn('أكّد لك هالموعد؟', 'Shall I confirm this visit for you?'));
  }
  async function search(signal: AbortSignal, single = false) {
    withdraw();
    const [{ slots }, rides] = await Promise.all([
      api.slots({ private: false, ...(withRide ? { district: 'all', days: 21 } : {}) }, signal),
      withRide ? api.careOffers({ barrier: 'transport', evening: period === 'evening', ride: true, step_free: false, remember: false }, signal) : undefined,
    ]);
    if (!alive()) return '';
    for (const offer of rides?.options ?? []) if (offer.ride) rideOffers.set(offer.slot_id, offer.offer_id);
    offered = slots.filter(slot => {
      const hour = new Date(new Date(slot.iso).getTime() + 3 * 3600000).getUTCHours();
      return slot.remaining > 0 && (!withRide || rideOffers.has(slot.id)) &&
        (period === 'morning' ? hour < 12 : period === 'evening' ? hour >= 16 : true);
    }).slice(0, 2);
    if (!offered.length) {
      phase = 'time';
      return withRide ? sayIn('ما لقيت موعد بهالوقت معه توصيل. وش الوقت الثاني اللي يناسبك؟', 'I couldn’t find a visit with a ride at that time. What other time would suit you?')
        : sayIn('ما لقيت موعد بهالوقت. وش الوقت الثاني اللي يناسبك؟', 'I couldn’t find a visit at that time. What other time would suit you?');
    }
    if (single || offered.length === 1) return propose(offered[0], signal);
    phase = 'choose';
    return offered.map((slot, i) => '• ' + (i === 0 ? sayIn('الأول', 'First') : sayIn('الثاني', 'Second')) + ' — ' + offerLabel(slot)).join('\n') +
      '\n' + sayIn('أي موعد يناسبك؟', 'Which visit suits you?');
  }
  async function answer(raw: string, spoken: boolean) {
    if (!alive() || !foreground || pending || (spoken && (muted || talking))) return;
    const words = normalized(raw);
    if (!words) return;
    if (spoken) call.message('u', raw);
    if (talking) { ++turn; talking = false; await stopPhoneSpeech().catch(() => {}); }
    if (!alive() || pending) return;
    pending = true;
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 12000);
    let reply: string;
    let goodbyeAfterReply = false;
    try {
      const choice = words.replace(/^(?:ابي|ابغي|اختار|ابغا|اختاري|i want|i choose) /, '').replace(/ (?:يناسبني|لو سمحتي|الله يعافيك)$/, '');
      const index = /^(?:(?:الموعد|الخيار) )?(?:الاول|الاولي|اول|١|1|first|the first)(?: واحد| one)?$/.test(choice) ? 0 :
        /^(?:(?:الموعد|الخيار) )?(?:الثاني|الثانيه|ثاني|٢|2|second|the second)(?: واحد| one)?$/.test(choice) ? 1 : -1;
      const { yes, no, stop } = screeningAnswer(words);
      const needsRide = screeningConcern(words) === 'transport';
      const cannot = /ما ?اقدر|ما يناسبني|صعب علي|ما يمديني|ما اقدر اجي|can t make|cannot make/.test(words);
      const evening = /مساء|المسا|بعد الدوام|المغرب|الليل|evening|after work/.test(words);
      const morning = /صباح|الصبح|بدري|morning/.test(words);
      const any = /اي وقت|اقرب موعد|المتاح|المواعيد المتاحه|available|any time|earliest/.test(words);
      if (morning || evening || any) period = evening ? 'evening' : morning ? 'morning' : 'any';

      const wasExploring = opening.phase !== 'scheduling';
      const conversation = opening.reply(words, yes, no || words === 'لا لا', stop);
      if (conversation !== undefined) {
        if (opening.phase === 'closed') { withdraw(); goodbyeAfterReply = true; }
        reply = conversation;
      } else if (wasExploring) {
        withRide = opening.ride;
        const plan = await api.plan(controller.signal);
        if (plan.confirmed && plan.slot && new Date(plan.slot.iso).getTime() > Date.now()) {
          phase = 'done';
          reply = sayIn('عندك موعد مؤكّد. ', 'You already have a confirmed visit. ') + label(plan.slot) + '.';
        } else if (period !== 'any' || any) reply = await search(controller.signal);
        else { phase = 'time'; reply = sayIn('وش الوقت اللي يناسبك للفحص؟', 'What time would suit you for the screening?'); }
      } else if (phase === 'done') reply = sayIn('تفاصيل الموعد في مواعيدي.', 'Your visit details are in Appointments.');
      else if (phase === 'declined' || words === 'لا لا' || (no && ['barrier', 'ride'].includes(phase))) {
        withdraw(); phase = 'declined'; reply = goodbye();
      } else if (needsRide && phase !== 'ride') {
        withdraw(); phase = 'ride';
        reply = sayIn('أبشري، خلّينا نشوف وش يسهّل عليك. تبين أدوّر لك على موعد معه توصيل؟', 'I understand getting there is difficult. Would you like me to look for a visit with a ride?');
      } else if (phase === 'ride') {
        if (yes || needsRide || /^(?:دوري|شوفي|ابحثي)(?: لي)?$/.test(words)) {
          withRide = true; reply = await search(controller.signal);
        } else if (/بدون توصيل|ما احتاج|ما ابي توصيل/.test(words)) {
          withRide = false; phase = 'time'; reply = sayIn('تم، أي وقت يناسبك للفحص؟', 'Of course. What time would suit you for the screening?');
        } else {
          phase = 'barrier'; reply = sayIn('على راحتك. ما طلبت لك توصيل ولا أكّدت الموعد.', 'Of course. I haven’t requested a ride or confirmed a visit.');
        }
      } else if (no || cannot) {
        if (phase === 'barrier') {
          phase = 'declined'; reply = goodbye();
        } else {
          withdraw(); phase = 'barrier';
          reply = sayIn('ولا يهمك. وش اللي يصعّب عليك الحضور؟', 'Of course. What makes it difficult for you to attend?');
        }
      } else if (morning || evening || any) {
        reply = await search(controller.signal);
      } else if (phase === 'time' && yes) {
        reply = await search(controller.signal, true);
      } else if (phase === 'choose' && offered[index]) {
        reply = await propose(offered[index], controller.signal);
      } else if (phase === 'confirm' && selected && yes) {
        const ride = rideOffers.get(selected.id);
        if (ride) {
          const receipt = await api.confirmOffer(ride, controller.signal);
          if (receipt.status !== 'confirmed') throw new Error('unconfirmed');
        } else {
          const plan = await api.book(selected.id, controller.signal);
          if (!plan.confirmed || plan.slot?.id !== selected.id) throw new Error('unconfirmed');
          if (alive()) useApp.getState().set({ plan });
        }
        phase = 'done'; goodbyeAfterReply = true; if (alive()) call.showPlan(); void refresh().catch(() => {});
        reply = ride ? sayIn('تأكّد موعدك ورتّبنا لك التوصيل. تلقين التفاصيل في مواعيدي. يعطيك العافية.', 'Your visit and ride are confirmed. Take care.')
          : sayIn('تم تأكيد موعدك. تلقين التفاصيل في مواعيدي، ويعطيك العافية.', 'Your visit is confirmed. You’ll find the details in Appointments. Take care.');
      } else if (phase === 'confirm' && selected) {
        reply = offerLabel(selected) + '. ' + sayIn('ما سمعت موافقتك زين. ودّك أأكّد هالموعد؟', 'I didn’t catch your answer. Would you like me to confirm this visit?');
      } else if (phase === 'choose') {
        reply = sayIn('تقدرين تختارين الأول أو الثاني، أو تقولين لي وش ما ناسبك.', 'You can choose the first or second visit, or tell me what doesn’t suit you.');
      } else {
        withdraw(); phase = 'time';
        reply = sayIn('خلّينا نترك هالموعد الحين. إذا ودّك بوقت ثاني، قولي لي متى يناسبك.', 'Let’s leave that visit for now. If you’d like another time, tell me what suits you.');
      }
    } catch {
      if (!alive()) return;
      withdraw(); phase = 'time';
      reply = withRide ? sayIn('ما قدرت أتحقّق من الموعد مع التوصيل. تقدرين تراجعين «مواعيدي» في التطبيق.', 'I couldn’t verify the visit with a ride. You can check Appointments in the app.')
        : sayIn('ما قدرت أتحقّق من الموعد الحين. تقدرين تراجعين «مواعيدي» في التطبيق.', 'I couldn’t verify the visit. You can check Appointments in the app.');
    } finally { clearTimeout(timeout); request = undefined; pending = false; }
    if (alive()) {
      await say(reply);
      if (alive() && (goodbyeAfterReply || phase === 'declined')) call.ended();
    }
  }
  const heard = audio.addListener('command', e => { if (e.id === call.id) void answer(e.text, true); });
  const failed = audio.addListener('recognizerEnded', e => { if (alive() && e.id === call.id) { inputFailed = true; call.inputIssue('unavailable'); } });
  async function listen() {
    const generation = ++listenerGeneration;
    try {
      const ok = await audio.listen(call.id, language.speech);
      if (!alive() || generation !== listenerGeneration) return;
      const issue = ok ? null : await audio.speechPermission() === 'denied' ? 'permission' : 'unavailable';
      if (!alive() || generation !== listenerGeneration) return;
      inputFailed = !ok;
      call.inputIssue(issue);
      if (ok) await mic();
    } catch { if (alive() && generation === listenerGeneration) call.inputIssue('unavailable'); }
  }
  const lifecycle = AppState.addEventListener('change', state => {
    if (!alive()) return;
    if (state === 'background') {
      foreground = false; ++listenerGeneration; ++turn;
      if (talking) { talking = false; call.speaking(false); void stopPhoneSpeech().catch(() => {}); }
      void audio.stopListener(call.id).catch(() => {});
    } else if (state === 'active' && !foreground) { foreground = true; if (!call.transportSearch) void listen(); }
  });
  return {
    async start() {
      if (call.transportSearch) {
        // The native audio session supplies transcripts. The patient has explicitly requested a search with a ride.
        opening.phase = 'scheduling';
        period = call.transportSearch.period;
        withRide = true;
        const controller = new AbortController();
        request = controller;
        const timeout = setTimeout(() => controller.abort(), 12000);
        pending = true;
        let reply: string;
        try {
          const plan = await api.plan(controller.signal);
          if (!alive()) return;
          if (plan.confirmed && plan.slot && Date.parse(plan.slot.iso) > Date.now()) {
            useApp.getState().set({ plan });
            call.showPlan(); phase = 'done';
            reply = sayIn('عندك موعد مؤكّد بالفعل. ', 'You already have a confirmed visit. ') + label(plan.slot) + '.';
          } else reply = await search(controller.signal);
        } catch {
          reply = sayIn('ما قدرت أتحقّق من المواعيد مع التوصيل الحين. تقدرين تعيدين البحث من مواعيدي.', 'I couldn’t check visits with a ride just now. You can retry in Appointments.');
        } finally { clearTimeout(timeout); pending = false; request = undefined; }
        if (alive()) await say(reply);
        return;
      }
      await say(screeningGreeting(sayIn, call.male));
      if (alive() && foreground) await listen();
    },
    send: text => { void answer(text, false); },
    mute: value => { muted = value; if (!value && inputFailed) void listen(); else void mic(); },
    end() {
      if (closed) return;
      closed = true; request?.abort(); ++turn; heard.remove(); failed.remove(); lifecycle.remove();
      void audio.stopListener(call.id).catch(() => {});
      if (talking) void stopPhoneSpeech().catch(() => {});
    },
  };
}
