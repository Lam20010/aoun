// Calls to the Aoun server. The app holds one random token for the person (in the phone's secure
// storage); no names, IDs or phone numbers live in the app.
import * as SecureStore from 'expo-secure-store';
import { API_BASE } from './config';
import { useApp } from './store';
import type { Catalog, DistrictNews, Me, Med, Msg, Plan, Records, Route, Slot, Walks } from './types';

const TOKEN_KEY = 'aoun_patient_token';
let token: string | null = null;

export class ApiError extends Error { constructor(public status: number, public detail: string) { super(detail); } }

type RequestOptions = { method?: string; body?: object; auth?: boolean | 'demo-body'; signal?: AbortSignal };

async function req<T>(path: string, init?: RequestOptions, retried = false): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const patient = init?.auth === false ? null : await ensurePatient();
  let body = init?.body;
  if (patient) {
    // The demo call endpoint expects the same patient credential in its JSON body.
    if (init?.auth === 'demo-body') body = { ...body, p: patient };
    else headers.authorization = 'Bearer ' + patient;
  }
  const r = await fetch(API_BASE + path, { method: init?.method ?? (body !== undefined ? 'POST' : 'GET'), headers,
    signal: init?.signal, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 401 && patient && !retried && !init?.signal?.aborted) {
    await ensurePatient(patient);
    return req<T>(path, init, true);
  }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new ApiError(r.status, String((j as { detail?: string }).detail ?? r.status));
  }
  return r.json() as Promise<T>;
}

/** Load the phone's demo session, or renew the exact credential the server rejected. */
let pending: Promise<string> | null = null;
export function ensurePatient(rejected?: string): Promise<string> {
  if (pending) return pending;
  if (token && token !== rejected) return Promise.resolve(token);
  pending = (async () => {
    if (!rejected) {
      token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
      if (token) return token;
    }
    const { voice, lang } = useApp.getState();
    const j = await req<{ token: string }>('/patient/demo', { body: { gender: voice, lang }, auth: false });
    token = j.token;
    await SecureStore.setItemAsync(TOKEN_KEY, j.token).catch(() => {});
    if (rejected) {
      synced = false;
      useApp.getState().set({ me: null, plan: null });
    }
    return j.token;
  })().finally(() => { pending = null; });
  return pending;
}

export type CareTurn = {
  reasoning_source: 'offline_demo' | 'anthropic';
  action: 'search_slots' | 'offer_callback' | 'review_refusal' | 'explain_screening' | 'clarify';
  options: {offer_id: string; start: string; center: string; ride: boolean}[];
  next_action?: string;
  screening?: {ar: string; en: string};
};
export type IntelligencePermissions = { allow_history: boolean; allow_learning: boolean; allow_model: boolean };
// عون 2.0: what the agents decided for this person, in the shape the server returns.
export type Barrier = 'far' | 'work_hours' | 'transport' | 'fear' | 'no_need' | 'other' | 'none';
export type CarePrefs = { barrier: Barrier; evening: boolean; ride: boolean; step_free: boolean; remember: boolean };
export type CareOffer = { offer_id: string; center: string; slot_id: string; start: string; travel_minutes: number; ride: boolean; step_free: boolean };
export type Visit = { start: string; center: string; kind: string; status: 'confirmed' | 'missed' | 'attended' | 'cancelled'; ride?: string | null };
export type InboxMessage = {
  id: string; kind: 'screening_invitation' | 'campaign_invitation' | 'appointment_reminder' | 'rebooking_invitation';
  delivered_at: string; booking_id: string | null; campaign_id: string | null; visit: Visit | null;
  campaign?: { kind: string; title_ar: string; title_en: string; days: number; window: string; active: boolean };
};
export type Journey = {
  case_id: string | null; stage: 'no_referral' | 'not_due' | 'due' | 'invited' | 'booked' | 'missed' | 'completed' | 'closed';
  current?: Visit | null; last?: Visit | null; visits?: { missed: number; attended: number }; invitations?: number;
  callback_at?: string | null; now?: string;
};
// Sehhaty-style services.
export type Flag = 'normal' | 'borderline' | 'high' | 'low' | 'urgent' | null;
export type Vital = { id: string; kind: 'bp' | 'glucose' | 'weight' | 'waist'; v1: number; v2: number | null; context: 'fasting' | 'random' | null;
  taken_at: string; source: 'me' | 'clinic'; flag: Flag; bmi?: number | null };
export type VaccineDose = { code: string; name_ar: string; name_en: string; dose: number; given_at: string; place_ar: string; place_en: string };
export type VaccineDue = { code: string; name_ar: string; name_en: string; last: string | null };
export type VaccineBooking = { id: string; code: string; start_local: string; sehhaty_ref: string; name_ar: string; name_en: string; place_ar: string; place_en: string };
export type ConsultDoctor = { id: string; name_ar: string; name_en: string; specialty_ar: string; specialty_en: string; gender: string; times: string[] };
export type Consult = { id: string; start: string; status: string; sehhaty_ref: string; reason: string; reason_ar: string; reason_en: string;
  doctor: Omit<ConsultDoctor, 'times'> };
export type Leave = { id: string; ref: string; start: string; end: string; days: number; place_ar: string; place_en: string; doctor_ar: string; doctor_en: string };
export type SavedPrefs = { saved: false } | { saved: true; barrier: Barrier; evening: boolean; ride: boolean; step_free: boolean; since: string };
export const api = {
  intelligencePermissions: () => req<IntelligencePermissions>('/v2/patient/intelligence-permissions'),
  savePermissions: (body: IntelligencePermissions) => req<IntelligencePermissions>('/v2/patient/intelligence-permissions', { method: 'PUT', body }),
  callDevice: () => req<{available: boolean; registered: boolean}>('/v2/patient/call-device'),
  interpretTurn: (id: string, utterance: string, remember: boolean) => req<CareTurn>(
    '/v2/patient/referrals/' + encodeURIComponent(id) + '/turn', { body: { utterance, allow_model_processing: true, remember_preferences: remember } }),
  confirmOffer: (offer_id: string, signal?: AbortSignal) => req<{ status: string }>('/v2/patient/confirm', { signal, body: { offer_id, accepted: true } }),
  referralDecision: (id: string, action: 'callback' | 'decline') => req(
    '/v2/patient/referrals/' + encodeURIComponent(id) + '/' + action, { body: { confirmed: true } }),
  registerDevice: (token: string) => req('/v2/patient/call-device', { method: 'PUT', body: { token } }),
  removeDevice: () => req('/v2/patient/call-device', { method: 'DELETE' }),
  callInvitation: (id: string) => req<{case_id: string}>('/v2/patient/call-invitations/' + encodeURIComponent(id)),
  inbox: () => req<{ messages: InboxMessage[] }>('/v2/patient/inbox'),
  journey: () => req<Journey>('/v2/patient/journey'),
  savedPrefs: () => req<SavedPrefs>('/v2/patient/memory'),
  forgetPrefs: () => req<{ forgotten: boolean }>('/v2/patient/memory', { method: 'DELETE' }),
  /** The behavioral and resource agents: up to three real offers for these preferences (or the saved ones). */
  careOffers: (prefs?: CarePrefs, signal?: AbortSignal) => req<{ options: CareOffer[]; next_action: string }>('/v2/patient/options', prefs ? { body: prefs, signal } : { method: 'POST', signal }),
  vitals: () => req<{ latest: Partial<Record<Vital['kind'], Vital>>; history: Vital[] }>('/patient/vitals'),
  addVital: (body: { kind: Vital['kind']; v1: number; v2?: number; context?: 'fasting' | 'random' }) => req<Vital>('/patient/vitals', { body }),
  vaccines: () => req<{ record: VaccineDose[]; due: VaccineDue[]; booked: VaccineBooking[] }>('/patient/vaccines'),
  bookVaccine: (code: string) => req<{ id: string; start_local: string; sehhaty_ref: string }>('/patient/vaccines/book', { body: { code } }),
  cancelVaccine: (id: string) => req('/patient/vaccines/bookings/' + encodeURIComponent(id) + '/cancel', { body: {} }),
  consults: () => req<{ upcoming: Consult[]; past: Consult[]; doctors: ConsultDoctor[]; reasons: { code: string; ar: string; en: string }[] }>('/patient/consults'),
  bookConsult: (doctor_id: string, start: string, reason: string) => req<Consult>('/patient/consults', { body: { doctor_id, start, reason } }),
  cancelConsult: (id: string) => req('/patient/consults/' + encodeURIComponent(id) + '/cancel', { body: {} }),
  leaves: () => req<{ leaves: Leave[] }>('/patient/leaves'),
  me: () => req<Me>('/patient/me'),
  catalog: () => req<Catalog>('/patient/catalog', { auth: false }),
  plan: (signal?: AbortSignal) => req<Plan>('/patient/plan', { signal }),
  slots: (opts: { days?: number; female?: boolean; district?: string; private?: boolean }, signal?: AbortSignal) =>
    req<{ district: string; slots: Slot[] }>(`/patient/slots?days=${opts.days ?? 14}&female=${opts.female ? 'true' : 'false'}&private=${opts.private === false ? 'false' : 'true'}${opts.district ? '&district=' + encodeURIComponent(opts.district) : ''}`, { signal }),
  sehhatyProfile: (profile: string) => req('/patient/sehhaty-profile', { method: 'PATCH', body: { profile } }),
  book: (slot_id: string, signal?: AbortSignal) => req<Plan>('/patient/book', { body: { slot_id }, signal }),
  cancel: () => req<Plan>('/patient/cancel', { body: {} }),
  language: (language: string) => req('/patient/language', { method: 'PATCH', body: { language } }),
  here: (lat: number, lon: number) => req<{ district: string; district_ar: string }>('/patient/here', { body: { lat, lon } }),
  family: (codes: string[]) => req('/patient/family-history', { method: 'PUT', body: { codes } }),
  records: () => req<Records>('/patient/records'),
  fileLink: async (id: string) => API_BASE + (await req<{ path: string }>(`/patient/files/${id}/link`)).path,
  meds: () => req<{ meds: Med[] }>('/patient/meds'),
  messages: () => req<{ doctors: { id: string; name_ar: string; name_en: string; specialty_ar: string; specialty_en: string }[]; messages: Msg[] }>('/patient/messages'),
  sendMessage: (body: string, doctor_id?: string) => req('/patient/messages', { body: doctor_id ? { body, doctor_id } : { body } }),
  appState: () => req<{ game: Record<string, unknown>; avatar: Record<string, unknown> }>('/patient/app-state'),
  saveState: (body: { game?: unknown; avatar?: unknown; helped?: number }) => req('/patient/app-state', { method: 'PUT', body }),
  calls: (on: boolean) => req<{ calls_ok: boolean }>('/patient/calls', { method: 'PATCH', body: { on } }),
  walks: () => req<Walks>('/patient/walks'),
  addWalk: (minutes: number) => req<Walks>('/patient/walks', { body: { minutes } }),
  district: () => req<DistrictNews>('/patient/district'),
  route: (to: 'plan' | 'walk', mode: 'walking' | 'driving' | 'transit', lat?: number, lon?: number) =>
    req<Route>(`/patient/route?to=${to}&mode=${mode}${lat !== undefined && lon !== undefined ? `&lat=${lat}&lon=${lon}` : ''}`),
  calendarLink: async () => API_BASE + (await req<{ path: string }>('/patient/calendar/link')).path,
  accessLog: () => req<{ entries: { doctor_ar: string; doctor_en: string; action: string; at: string }[] }>('/patient/access-log'),

  // An outreach invitation is answered with the resident's bearer token. The standalone rehearsal uses a demo key.
  start: (voice: string, lang: string, invitation?: string, signal?: AbortSignal) => invitation
    ? req<{ k: string; agent_id: string }>('/v2/patient/call-invitations/' + encodeURIComponent(invitation) + '/answer', { body: { voice, lang }, signal })
    : req<{ k: string; agent_id: string }>('/demo/start', { body: { voice, lang }, auth: 'demo-body', signal }),
  bind: (k: string, conversationId: string) => k.startsWith('ringcall_')
    ? req('/v2/patient/calls/' + k + '/bind', { body: { conversation_id: conversationId } })
    : req('/demo/bind', { body: { k, conversation_id: conversationId }, auth: false }),
  status: (k: string) => req<{ location: 'idle' | 'asked' | 'allowed' | 'refused' }>(
    k.startsWith('ringcall_') ? '/v2/patient/calls/' + k + '/status' : '/demo/status?k=' + encodeURIComponent(k), { auth: k.startsWith('ringcall_') }),
  location: (k: string, allow: boolean, lat?: number, lon?: number) => k.startsWith('ringcall_')
    ? req('/v2/patient/calls/' + k + '/location', { body: { allow, lat, lon } })
    : req('/demo/location', { body: { k, allow, lat, lon }, auth: false }),
  callPlan: (k: string) => req<Plan>(k.startsWith('ringcall_') ? '/v2/patient/calls/' + k + '/plan' : '/demo/plan?k=' + encodeURIComponent(k), { auth: k.startsWith('ringcall_') }),
};

/** Refresh the person and their plan into the store. */
export async function refresh(): Promise<void> {
  await ensurePatient();
  const me = await api.me();
  useApp.getState().set({ me, plan: me.plan });
  if (!synced) { synced = true; pullState().catch(() => { synced = false; }); }
}

// The game and the assistant's look live on the server too, so they follow the person to another phone.
let synced = false;
async function pullState() {
  const st = await api.appState();
  const local = useApp.getState();
  const patch: Record<string, unknown> = {};
  if (st.game && Object.keys(st.game).length) patch.game = st.game; else if (local.game) api.saveState({ game: local.game }).catch(() => {});
  if (st.avatar && Object.keys(st.avatar).length) patch.avatar = st.avatar; else if (Object.keys(local.avatar).length) api.saveState({ avatar: local.avatar }).catch(() => {});
  if (Object.keys(patch).length) local.set(patch as never);
}

let saveT: ReturnType<typeof setTimeout> | null = null;
let helpedPending = 0;
/** Save the game or the look a moment after the last change. `helped` = neighbours newly helped. */
export function saveSoon(what: { game?: boolean; avatar?: boolean; helped?: number }) {
  helpedPending += what.helped ?? 0;
  if (saveT) clearTimeout(saveT);
  saveT = setTimeout(() => {
    const s = useApp.getState();
    const helped = Math.min(4, helpedPending); helpedPending = 0;
    api.saveState({ game: s.game ?? undefined, avatar: s.avatar, helped }).catch(() => {});
  }, 800);
}
