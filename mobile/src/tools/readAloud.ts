import { pickupTime } from '../data/plan';
import { normalized } from '../voice/turns';
// What the assistant can read to the person, straight from their own data. The phone builds the lines
// and speaks them with its own voice: the agent asks for a topic and never receives the contents.
import { api } from '../api';
import { langInfo, t as tr, tx, type Key, type Lang } from '../i18n';
import { useApp } from '../store';

export const READ_TOPICS = ['screen', 'home', 'appointments', 'file', 'plan', 'results', 'diagnoses', 'messages', 'medicines', 'vitals', 'vaccines', 'record', 'everything'] as const;
export type Topic = typeof READ_TOPICS[number];

const W = (lang: Lang, ar: string, en: string) => tx(lang, ar, en, useApp.getState().voice === 'm');
const pk = (o: Record<string, unknown> | null | undefined, k: string, lang: Lang) => String((o?.[`${k}_${lang === 'ar' ? 'ar' : 'en'}`] ?? o?.[`${k}_ar`]) ?? '');
const flagText = (flag: string | null, lang: Lang) => tr(lang, (flag ?? 'normal') as Key);
const day = (iso: string, lang: Lang) => new Date(iso).toLocaleDateString(langInfo(lang).locale, { day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh' });

export async function linesFor(topic: Topic, lang: Lang, detail?: string, subject?: string): Promise<string[]> {
  const st = useApp.getState();
  if (topic === 'screen') return st.screenText;
  if (topic === 'home') return linesFor('appointments', lang);
  if (topic === 'file') {
    const me = st.me ?? await api.me();
    const profile = me.sehhaty;
    const name = lang === 'ar' ? profile?.name_ar || profile?.first_name_ar : profile?.name_en || profile?.first_name_en;
    return [W(lang, 'هذا ملفك في عون.', 'This is your Aoun profile.'), name].filter((v): v is string => !!v);
  }
  if (topic === 'appointments') {
    const plan = st.plan ?? await api.plan();
    const slot = plan?.slot;
    if (!slot || new Date(slot.iso).getTime() <= Date.now()) return [W(lang, 'ما عندك موعد قادم.', 'You have no upcoming visit.')];
    if (detail === 'pickup') {
      if (!plan.confirmed || !plan.ride || slot.kind === 'home_visit') return [W(lang, 'ما عندك توصيل مؤكّد لهالموعد.', 'There is no confirmed pickup for this visit.')];
      if (plan.ride.mode === 'metro') return [tr(lang, 'rideMetro')];
      return [tr(lang, 'rideCar', { t: pickupTime(slot.iso, plan.ride.pickup_minutes ?? 30, lang) })];
    }
    const status = W(lang, plan.confirmed ? 'موعدك المؤكد' : 'موعد مقترح بانتظار تأكيدك',
      plan.confirmed ? 'Your confirmed visit' : 'Proposed visit, awaiting confirmation');
    const date = new Date(slot.iso).toLocaleString(langInfo(lang).locale, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' });
    const center = pk(slot as never, 'center', lang);
    const fact = detail === 'time' ? date : detail === 'place' ? center :
      detail === 'doctor' ? pk(slot.doctor as never, 'name', lang) :
      detail === 'cost' ? pk(slot.cost as never, 'say', lang) : [date, center].filter(Boolean).join('، ');
    return fact ? [status + '، ' + fact] : [W(lang, 'هالتفصيل ما هو مسجّل في الموعد.', 'That detail is not listed for this visit.')];
  }
  if (topic === 'everything') return [W(lang, 'وش الجزء اللي ودّك أقرأه لك؟', 'Which part would you like me to read?')];
  if (topic === 'plan') {
    const p = st.plan;
    if (!p?.slot) return [W(lang, 'ما عندك موعد للحين.', 'You have no appointment yet.')];
    const s = p.slot;
    return [
      W(lang, 'موعدك', 'Your appointment') + ': ' + (lang === 'ar' ? p.screening_ar : p.screening_en),
      new Date(s.iso).toLocaleString(langInfo(lang).locale, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' }),
      (lang === 'ar' ? s.center_ar : s.center_en ?? s.center_ar) + (s.doctor ? '، ' + pk(s.doctor as never, 'name', lang) : ''),
      s.cost ? (s.cost.free ? W(lang, 'مجاني عبر صحتي', 'Free through Sehhaty') : (lang === 'ar' ? s.cost.note_ar : s.cost.note_en)) : '',
    ].filter(Boolean);
  }
  if (topic === 'results' || topic === 'diagnoses' || topic === 'record') {
    const r = await api.records();
    const list = r.records.filter(x => topic === 'record' || (topic === 'diagnoses' ? x.kind === 'diagnosis' : ['lab', 'imaging', 'result'].includes(x.kind) || (x.kind !== 'diagnosis' && !!x.flag)));
    const tokens = normalized(subject ?? '').split(' ').map(w => w.replace(/^ال/, '')).filter(Boolean);
    const matched = tokens.length ? list.filter(item => {
      const name = normalized([item.title_ar, item.title_en, item.test_key, item.screening].join(' '));
      return tokens.every(word => name.includes(word));
    }) : list;
    const sorted = matched.sort((a, b) => Date.parse(b.taken_at) - Date.parse(a.taken_at));
    if (!sorted.length) return [W(lang, 'ما فيه بيانات مسجّلة لهذا الطلب.', 'There is no entry for this request.')];
    // One test asked for: its latest result. Otherwise: the latest result of each test, up to six.
    const seen = new Set<string>();
    const pick = tokens.length ? sorted.slice(0, 1) : sorted.filter(x => {
      const k = x.test_key || x.title_en || x.title_ar;
      if (seen.has(k)) return false; seen.add(k); return true;
    }).slice(0, 6);
    return pick.map(latest => [pk(latest as never, 'title', lang), latest.value ? [latest.value, latest.unit].filter(Boolean).join(' ') : pk(latest as never, 'summary', lang),
      latest.flag ? flagText(latest.flag, lang) : '', day(latest.taken_at, lang)].filter(Boolean).join('، '));
  }
  if (topic === 'messages') {
    const m = await api.messages();
    const name = (id: string) => pk(m.doctors.find((d) => d.id === id) as never, 'name', lang);
    const doc = m.messages.filter((x) => x.sender === 'doctor').slice(-1);
    return doc.length ? doc.map((x) => name(x.doctor_id) + ' ' + W(lang, 'يقول', 'says') + ': ' + (x.translated ?? x.body))
      : [W(lang, 'ما فيه رسائل من الطبيب.', 'No messages from your doctor.')];
  }
  if (topic === 'medicines') {
    const r = await api.meds();
    const act = r.meds.filter((x) => x.active);
    if (detail === 'schedule' && act.length) {
      return act.map(x => [pk(x as never, 'name', lang), x.times.join(W(lang, ' و ', ' and ')) || W(lang, 'الوقت غير مسجّل', 'No time listed')].join('، '));
    }
    const past = r.meds.filter((x) => !x.active);
    const names = (xs: typeof act) => xs.map(x => pk(x as never, 'name', lang)).filter(Boolean).join('، ');
    const out: string[] = [];
    out.push(act.length ? W(lang, 'أدويتك الحالية', 'Current medicines') + ': ' + names(act) : W(lang, 'ما عندك أدوية حالية.', 'You have no current medicines.'));
    if (past.length) out.push(W(lang, 'أدوية سابقة', 'Past medicines') + ': ' + names(past));
    return out;
  }
  if (topic === 'vitals') {
    const v = await api.vitals();
    const label: Record<string, Key> = { bp: 'vBp', glucose: 'vGlucose', weight: 'vWeight', waist: 'vWaist' };
    const unit: Record<string, string> = { bp: 'mmHg', glucose: 'mg/dL', weight: 'kg', waist: 'cm' };
    const lines = Object.values(v.latest).filter(Boolean).map((x) => [tr(lang, label[x!.kind]),
      (x!.kind === 'bp' ? `${Math.round(x!.v1)}/${Math.round(x!.v2 ?? 0)}` : String(x!.v1)) + ' ' + unit[x!.kind],
      x!.flag ? (x!.flag === 'urgent' ? tr(lang, 'vVeryHigh') : flagText(x!.flag, lang)) : '', day(x!.taken_at, lang)].filter(Boolean).join('، '));
    return lines.length ? lines : [tr(lang, 'vNone')];
  }
  if (topic === 'vaccines') {
    const v = await api.vaccines();
    const due = v.due.map((x) => tr(lang, 'xDue') + ': ' + pk(x as never, 'name', lang));
    const booked = v.booked.map((x) => tr(lang, 'xBooked') + ': ' + pk(x as never, 'name', lang) + '، ' + day(x.start_local, lang));
    const all = [...booked, ...due];
    return all.length ? all : [tr(lang, 'xNone')];
  }
  return [];
}
