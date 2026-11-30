// Transcripts keep their original spelling for display. Normalization is only for matching.
export const normalized = (value: string) => value.normalize('NFKD').toLowerCase()
  .replace(/[\p{M}ـ]/gu, '').replace(/([اوي])\1{2,}/g, '$1').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const wake = /^(?:(?:هلا |مرحبا |السلام عليكم |طيب )?(?:يا\s*)?(?:رفيده|روفيده|رفيدا|روفيدا|رفيداء|رفيد)|(?:hey |hi |ya )?(?:rufaydah|rufayda|rufaida|rufaidah|rafeed))(?= |$)\s*/u;
export type Destination = 'appointments' | 'file' | 'medicines' | 'results' | 'messages' | 'plan' | 'record' | 'vaccines' | 'vitals' | 'home';
export function navigationIntent(text: string): { screen: Destination; read: boolean; subject?: string; detail?: 'time' | 'place' | 'doctor' | 'cost' | 'pickup' | 'schedule' } | undefined {
  const value = normalized(text);
  // Changes, previous visits and clinical advice belong to the conversational assistant.
  if (/احجز|حجز|الغاء|الغي|اجل|تاجيل|غير|تغيير|عدلي|السابق|اوقف|اتوقف|هل اخذ|اعراض|ينفع|جرعتي|book\b|cancel|change|reschedul|previous|side effect|should i|stop taking/.test(value)) return;
  const silent = /(?:بدون (?:صوت|قراءه)|لا تقر[اي]|لا تتكلم|بصمت|without (?:speaking|reading)|silently|don t read|no readout)/.test(value);
  const read = /(?:اقر[اي]+|اقرا|تقرين|تقر[اي]|اسمعيني|سمعيني|وش مكتوب|ايش مكتوب|وش عندي|وش موعد|وش دوا|متي|\bread\b|\baloud\b|\bwhen\b|\btell me\b)/u.test(value);
  const pickup = /(?:متي|اي ساعه|وقت).*(?:السياره|السواق|التوصيل)|(?:السياره|السواق|التوصيل).*(?:متي|اي ساعه)|(?:when|what time).*(?:ride|pick.?up|driver)|pickup time/.test(value);
  let screen: Destination;
  if (/نتيج|نتايج|نتائج|\bresults?\b/.test(value)) screen = 'results';
  else if (/رسايل|رسائل|رسال[ته]|وش قال(?:ت)? (?:الدكتور|الطبيب)|\bmessages?\b/.test(value)) screen = 'messages';
  else if (/ادوي|دواي|الدواء|علاجاتي|\b(?:meds|medicines?|medications?|prescriptions?)\b/.test(value)) screen = 'medicines';
  else if (pickup || /مواعيد|الموعد|موعدي|\bappointments?\b|\bnext visit\b/.test(value)) screen = 'appointments';
  else if (/خطتي|خطه موعد|خطه الفحص|my plan/.test(value)) screen = 'plan';
  else if (/سجلي الصحي|السجل الصحي|health record/.test(value)) screen = 'record';
  else if (/لقاح|تطعيم|vaccin/.test(value)) screen = 'vaccines';
  else if (/القراءات الحيويه|قياساتي|my vitals/.test(value)) screen = 'vitals';
  else if (/ملفي|ملف الشخصي|الملف|حسابي|بروفايلي|\b(?:profile|my file)\b/.test(value)) screen = 'file';
  else if (/الرئيسيه|home screen/.test(value)) screen = 'home';
  else return;
  const opening = /افتح|وديني|روحي|وريني|ودني|خدني|خذيني|\b(?:open|show|navigate|go to)\b/.test(value);
  const detail = screen === 'appointments' ? (
    pickup ? 'pickup' : /وين|مكان|موقع|اي مركز|where|location/.test(value) ? 'place' :
    /الدكتور|الطبيب|which doctor|who is/.test(value) ? 'doctor' :
    /تكلف|السعر|بكم|price|cost/.test(value) ? 'cost' :
    /متي|توقيت|اي ساعه|وقت موعد|when|what time/.test(value) ? 'time' : undefined
  ) : screen === 'medicines' && /متي|توقيت|مواعيد|when|schedule/.test(value) ? 'schedule' : undefined;
  // A named result must match a record. Falling back to an unrelated latest result would mislead the listener.
  const subject = screen === 'results' && (/(?:نتيج[هة]|تحليل) (?:تحليل )?(.+?)$/.exec(value)?.[1] ?? /(?:result (?:for|of)|my) (.+?) (?:test|result)$/.exec(value)?.[1]);
  const named = subject && !/^(?:الفحص|فحصي|التحليل|الاخير[هه]?|لي|لي بصوت|هنا|عندي|latest|last)$/.test(subject);
  return { screen, read: !silent && (read || !!detail || !opening), ...(detail ? { detail } : {}), ...(named ? { subject } : {}) };
}

export class WakeGate {
  private until = 0;
  private remoteUntil = 0;
  constructor(explicit = false) { if (explicit) this.arm(); }
  arm() { this.until = Date.now() + 20000; }
  mayReply() { return Date.now() < this.remoteUntil; }
  hear(text: string, typed = false) {
    const value = normalized(text);
    const match = wake.exec(value);
    this.remoteUntil = 0;
    if (!value || (!match && !typed && Date.now() >= this.until)) return { kind: 'ignore' } as const;
    this.arm();
    const command = match ? value.slice(match[0].length).trim() : value;
    if (!command) return { kind: 'wake' } as const;
    const go = navigationIntent(command);
    if (go) return { kind: 'navigate', ...go, wake: !!match } as const;
    // A follow-up refers to the visible screen, including a screen opened by touch.
    if (!/(?:لا تقر|لا ابي|ما ابي|بدون صوت|don t|do not)/.test(command) &&
        /^(?:(?:طيب|ممكن|ابي|ابغاك|ابيك|لو سمحتي|لو سمحت|تكفين|الحين|please) )*(?:(?:و?اقر[اي]+|تقرين|تقري)(?:ها|ه|هم)?(?: لي)?(?: (?:اللي|الي|وش|ايش|مكتوب|هنا|قدامي|بالشاشه|في|علي|هذي|ذي|هالشاشه|الشاشه|الصفحه|بصوت|عالي|بصوتك|الكلام|المكتوب|مكتوبه|الظاهر|الموجود|موجود|المعروض|التفاصيل|المعلومات|كل|شي))*|(?:وش|ايش) (?:اللي )?مكتوب(?: هنا)?|read(?: (?:it|this|the|screen|page|to|me|out|loud|aloud|what|s|here|please))*)$/.test(command)) {
      return { kind: 'read' as const, wake: !!match };
    }
    this.remoteUntil = Date.now() + 45000;
    return { kind: 'agent' } as const;
  }
}

// These instructions reach each live session even when the service uses an older saved script.
export const bookingTurnGuide = [
  'Introduce yourself by name as from Aoun and ask permission to talk about screening. A yes to talking only permits the conversation. Ask when they last had this screening, if ever. If never or long ago, ask once what got in the way. Accept a correction or a wish to keep the reason private. If screened recently, acknowledge and close without a duplicate booking. If the patient already volunteered the barrier, skip the history probe and reflect that barrier without blame. Give one relevant reassurance without promising a medical outcome. Ask if they would like you to look for an appointment, then wait. Only after agreement may you look up or offer a time. Consent to search is separate from confirmation of a specific slot. Respect “not now” immediately.',
  'The patient app shows one decision at a time. Keep every turn to one short statement and at most ONE question, then wait. The first message counts as already spoken.',
  'Remember everything the person volunteered. Once they agree to a search, apply any time preference they already gave; if they said no ride, address transport directly. Do not ask an answered question, paraphrase it, or prompt again during silence. Repeat only if requested.',
  'Use the tools to propose one real slot. With a refusal, clarify only the missing constraint. Offer only relevant support. Never recite a menu of unrelated services.',
  'When presenting alternatives, present at most two real choices, each on its own line starting with a bullet, followed by a single choice question. Never speak the bullet symbol. Preserve the actual times, location and payable cost.',
  'After selection, summarize the selected visit and price once, ask for final booking consent once and wait. Confirm only on successful tool result. If booking tools are unavailable, say so without offering invented bookings.',
].join(' ');

// The phone page in a browser has no on-device voice: the agent hears every turn (she tapped to talk) and reads aloud herself.
export const webAssistantGuide = 'This is the browser version of the app: the phone has no voice of its own, so YOU are the voice. The microphone is open only because she tapped you, so everything you hear is meant for you: answer every turn and never use skip_turn. When read_screen returns text, read that text to her now in her language, warmly and briefly, exactly as returned (it is her own record and she asked); do not add, guess or interpret numbers, and suggest her doctor for any explanation. Keep listening after each answer and ask one short follow-up only if useful. Do not end the conversation unless she says goodbye.';

export const assistantGuide = 'Foreground app assistant. Stay silent until addressed. On يا رفيدة the phone says exactly «سم، كيف أقدر أخدمك؟». Opening a screen is silent. A readout speaks only the requested fact or the most relevant item from the current screen; no headings, buttons or unrelated records. Never echo its acknowledgement or its readout. For other directed requests perform the relevant tool once and wait. Do not volunteer follow-up questions.';

export interface CaptionPart { bullet: boolean; text: string }
export function captionParts(text: string): CaptionPart[] {
  const result: CaptionPart[] = [];
  const add = (value: string, bullet = false) => { if (value.trim()) result.push({ bullet, text: value.trim() }); };
  // Voice direction tags such as [happy] are for her voice only, never shown.
  const shown = text.replace(/\[[^\]\n]{1,40}\]/g, ' ').replace(/[ \t]{2,}/g, ' ');
  for (const line of shown.replace(/\s*[•●]\s*/g, '\n• ').split(/\r?\n/)) {
    const inline = /^(.{1,75}(?:خيارات|خيارين|مواعيد|options|choices)(?:[^:：]{0,22})[:：])\s*(.+?)(?:[.。]\s+(.+))?$/iu.exec(line);
    if (inline) {
      const choices = inline[2].split(/\s*(?:[؛;]|[،,](?![0-9٠-٩])|\s+(?:ولا|أو|او|or)\s+)\s*/iu).filter(Boolean);
      if (choices.length >= 2) {
        add(inline[1]); choices.forEach(choice => add(choice, true)); add(inline[3] ?? ''); continue;
      }
    }
    const list = /^\s*(?:[-*•]|[0-9٠-٩]+[.)-])\s+(.+)$/u.exec(line);
    if (list) { add(list[1], true); continue; }
    // Handle spoken alternatives when transcription removes list formatting.
    const parts = line.trim().replace(/([.!?؟])\s+/gu, '$1\n').split('\n');
    let prose: string[] = [];
    const flush = () => { add(prose.join(' ')); prose = []; };
    for (const part of parts) {
      const split = part.trim().split(/\s*[,،]?\s+(?:ولا|أو|او|or)\s+/iu);
      if (split.length < 2 || !/(?:موعدين|المواعيد|الصباح|المساء|صباح|مساء|صباحًا|مساءً|الساعة|الساعه|مركز|عيادة|clinic|morning|evening|[٠-٩0-9][：:][٠-٩0-9])/iu.test(part) || (!/[؟?]\s*$/.test(part) && !/[:：]/.test(part))) { prose.push(part.trim()); continue; }
      const lead = /^(.*?[:：]|(?:.*?[.!؟?]\s*)?(?:تفضّلين|تفضلين|تفضّل|تفضل|تبين|تبي|تبغين|ودك|would you prefer|do you prefer|would you like))\s*/iu.exec(split[0]);
      if (lead) { prose.push(lead[1]); split[0] = split[0].slice(lead[0].length); }
      flush();
      for (const choice of split) {
        for (const item of choice.split(/[,،]\s+/)) add(item.replace(/[؟?]\s*$/, ''), true);
      }
    }
    flush();
  }
  return result;
}

// Older hosted scripts can still put two separate decisions in the same reply.
// Keep the first question and any explicitly attached list. The next user answer
// supplies the context for the next decision; never infer consent from a choice.
export function oneDecision(original: string): string {
  const text = original.trim();
  const first = text.search(/[؟?]/u);
  if (first < 0 || !/[؟?]/u.test(text.slice(first + 1))) return text;
  const remaining = text.slice(first + 1).trim();
  const second = remaining.match(/^([^؟?]+[؟?])/u)?.[1] ?? '';
  if (/^(?:[•*-]|[0-9٠-٩]+[.)])/u.test(remaining)) {
    const listed = remaining.split('\n').filter(l => /^\s*(?:[•*-]|[0-9٠-٩]+[.)])/u.test(l));
    if (listed.length) return [text.slice(0, first + 1), ...listed].join('\n');
  }
  // “Which time works? Morning or evening?” is a single choice.
  if (/(?:وقت|الوقت|تفضل|تفضّل|تختار|which|prefer)/iu.test(text.slice(0, first)) &&
      /\s(?:ولا|أو|او|or)\s/iu.test(second) && !/[.؟?].+\S/u.test(second.slice(0,-1))) {
    return text.slice(0, first + 1) + '\n' + second.slice(0,-1).split(/\s*[,،]?\s+(?:ولا|أو|او|or)\s+/iu).map(s => '• ' + s.trim()).join('\n');
  }
  return text.slice(0, first + 1);
}
