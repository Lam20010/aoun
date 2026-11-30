import { stopPhoneSpeech } from '../tools/app';
import { screeningGreeting } from './screeningConversation';
// One live agent at a time (the booking call or the in-app assistant), shared by every screen.
// Screens call start('booking-call') / start('app-assistant'); everything agent-specific comes from
// the agent's AgentDef, so a new agent needs no change here.
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform, View } from 'react-native';
import { usePathname } from 'expo-router';
import { phoneBooking, type InputIssue } from './phoneBooking';
import { assistantInput } from './assistantInput';
import { assistantGuide, bookingTurnGuide, normalized, webAssistantGuide } from './turns';
import { NativeVoiceCall, nativeCallAudio } from './NativeVoiceCall';
import * as Location from 'expo-location';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { ConversationProvider, useConversation } from '@elevenlabs/react-native';
import { getAgent, type AgentDef } from '../agents';
import { api, ApiError, refresh } from '../api';
import { detectLang } from './detectLang';
import { tx, langInfo, t } from '../i18n';
import { useApp, type Voice } from '../store';
import { toolsFor } from '../tools';
import { neighbourhoodWithin } from '../here';
import type { RetryCall, VoiceControls } from './BookingVoiceRetry';

export type SessionStatus = 'idle' | 'connecting' | 'connected' | 'error';

interface SessionApi {
  inputIssue: InputIssue;
  bookingError: 'session' | 'microphone' | 'busy' | 'invitation' | null;
  phoneBookingActive: boolean;
  active: AgentDef | null;
  status: SessionStatus;
  bookingRetry: RetryCall | null;
  speaking: boolean;
  muted: boolean;
  awaitingCommand: boolean;
  /** last thing the agent said (for the assistant bar) */
  lastReply: string;
  /** the call reached "let me read you the plan" */
  planShown: boolean;
  /** increases each time a session ends, so screens can react */
  endedCount: number;
  start: (key: string, voiceOverride?: Voice, invitation?: string, wakeOnly?: boolean) => Promise<void>;
  stop: () => void;
  setMuted: (m: boolean) => void;
  send: (text: string) => void;
}

const Ctx = createContext<SessionApi | null>(null);

export function useAgentSession(): SessionApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAgentSession outside AgentSessionProvider');
  return v;
}

export function AgentSessionProvider({ children }: { children: ReactNode }) {
  return (
    <ConversationProvider>
      <Inner>{children}</Inner>
    </ConversationProvider>
  );
}

function Inner({ children }: { children: ReactNode }) {
  const path = usePathname();
  const displayedScreen = useRef('');
  useEffect(() => {
    if (path !== '/assistant') displayedScreen.current = path.split('/').filter(Boolean).at(-1) ?? '';
  }, [path]);
  const conv = useConversation();
  const convRef = useRef(conv);
  useEffect(() => { convRef.current = conv; }, [conv]);
  const startRef = useRef<SessionApi['start'] | null>(null);

  const [active, setActive] = useState<AgentDef | null>(null);
  const [status, setStatus] = useState<SessionStatus>('idle');
  // A message typed before the assistant has connected waits here and is sent the moment she connects.
  const queued = useRef<string[]>([]);
  const [bookingRetry, setBookingRetry] = useState<RetryCall | null>(null);
  const [browserSpeaking, setBrowserSpeaking] = useState(false);
  const browserControls = useRef<VoiceControls | null>(null);
  const deliver = useCallback((text: string) => {
    if (browserControls.current) browserControls.current.send(text);
    else convRef.current.sendUserMessage(text);
  }, []);
  const statusNow = useRef<SessionStatus>('idle');
  useEffect(() => {
    statusNow.current = status;
    if (status === 'connected') {
      const waiting = queued.current.splice(0);
      for (const text of waiting) { try { deliver(text); } catch {} }
    }
    if (status === 'idle' || status === 'error') queued.current = [];
  }, [status, deliver]);
  const [muted, setMutedState] = useState(false);
  const closeListener = useRef<(() => void) | null>(null);
  const unavailableWakeLocale = useRef<string | null>(null);
  const input = useRef<ReturnType<typeof assistantInput> | null>(null);
  const [awaitingCommand, setAwaitingCommand] = useState(false);
  const [relayAudio, setRelayAudio] = useState(false);
  const [inputIssue, setInputIssue] = useState<InputIssue>(null);
  const [bookingError, setBookingError] = useState<SessionApi['bookingError']>(null);
  const [phoneBookingActive, setPhoneBookingActive] = useState(false);
  const [reading, setReading] = useState(false);
  const userMute = useRef(false);
  const [lastReply, setLastReply] = useState('');
  const [planShown, setPlanShown] = useState(false);
  const [endedCount, setEndedCount] = useState(0);
  const server = useRef<{ k: string; poll?: ReturnType<typeof setInterval>; asked?: boolean } | null>(null);
  const runId = useRef(0);

  const clearServer = () => {
    if (server.current?.poll) clearInterval(server.current.poll);
    server.current = null;
  };

  const finish = useCallback(() => {
    ++runId.current;
    closeListener.current?.();
    if (input.current) {
      input.current.close();
      input.current = null;
      void stopPhoneSpeech().catch(() => {});
    }
    setReading(false);
    setBookingError(null);
    setInputIssue(null);
    setPhoneBookingActive(false);
    setAwaitingCommand(false);
    userMute.current = false;
    clearServer();
    setBookingRetry(null);
    setBrowserSpeaking(false);
    setActive(null);
    setStatus('idle');
    setMutedState(false);
    setEndedCount((n) => n + 1);
  }, []);

  const stop = useCallback(() => {
    finish();
    browserControls.current?.end();
    try { convRef.current.endSession(); } catch {}
  }, [finish]);

  const setMuted = useCallback((m: boolean) => {
    userMute.current = m;
    setMutedState(m);
    if (browserControls.current) browserControls.current.mute(m);
    else try { convRef.current.setMuted(m); } catch {}
  }, []);

  const syncPlan = useCallback(async (k: string, afterConfirm: boolean) => {
    try {
      const p = await api.callPlan(k);
      const st = useApp.getState();
      st.set({ plan: p });
      // the confirmation and the app follow the language the person spoke in the call
      if (afterConfirm && p.language && p.language !== st.lang) st.set({ lang: p.language as typeof st.lang });
      if (afterConfirm) { setPlanShown(p.confirmed); refresh().catch(() => {}); }
    } catch {}
  }, []);

  // Follow the language the person speaks, in the whole app.
  const followLanguage = useCallback((text: string) => {
    const l = detectLang(text);
    const st = useApp.getState();
    if (!l || l === st.lang) return;
    st.set({ lang: l });
    api.language(l).catch(() => {});
  }, []);

  // The booking call asks for the location through the server; the phone shows its own prompt.
  const watchLocation = useCallback((k: string) => {
    const s = server.current;
    if (!s) return;
    s.poll = setInterval(async () => {
      if (server.current !== s || s.asked) return;
      try {
        const st = await api.status(k);
        if (st.location !== 'asked' || server.current !== s || s.asked) return;
        server.current.asked = true;
        const lang = useApp.getState().lang;
        const answer = async (allow: boolean) => {
          let position: Location.LocationObject | null = null;
          if (allow) {
            try {
              const perm = await Location.requestForegroundPermissionsAsync();
              if (perm.granted) position = await Promise.race([
                Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
                new Promise<null>(resolve => setTimeout(() => resolve(null), 7000)),
              ]);
            } catch { /* Continue with the registered district. */ }
          }
          if (server.current !== s) return;
          try {
            await api.location(k, !!position, position?.coords.latitude, position?.coords.longitude);
            if (server.current !== s) return;
            const decision = position ? tx(lang, 'شاركت موقعي.', 'I shared my location.') :
              tx(lang, 'استخدمي الحي المسجل وكمّلي البحث.', 'Use my registered district and continue the search.');
            deliver(decision);
          } catch { /* The patient may still state their preferred district directly. */ }
        };
        Alert.alert(t(lang, 'locTitle'), t(lang, 'locBody'), [
          { text: t(lang, 'dontAllow'), style: 'cancel', onPress: () => answer(false) },
          { text: t(lang, 'allow'), onPress: () => answer(true) },
        ]);
      } catch {}
    }, 1000);
  }, [deliver]);

  const start = useCallback(async (key: string, voiceOverride?: Voice, invitation?: string, wakeOnly = false) => {
    const def = getAgent(key);
    if (active && key === 'booking-call' && active.key === key && statusNow.current === 'error') {
      ++runId.current;
      browserControls.current?.end();
      setBookingRetry(null);
      clearServer();
    } else if (active) stop();
    // A browser holds one voice connection at a time: close any that is still open, so two never speak at once.
    if (Platform.OS === 'web' && convRef.current.status !== 'disconnected') {
      try { void Promise.resolve(convRef.current.endSession()).catch(() => {}); } catch {}
    }
    const my = ++runId.current;
    const { lang, addLine, voice: preferredVoice } = useApp.getState();
    const voice = voiceOverride ?? preferredVoice;
    const persona = def.personas[voice];
    setBookingError(null);
    setInputIssue(null);
    setActive(def);
    statusNow.current = 'connecting';
    setStatus('connecting');
    setLastReply('');
    setPlanShown(false);
    if (def.mode === 'call') useApp.getState().set({ lines: [] });

    const current = () => my === runId.current;
    const ctx = {
      isCurrent: current,
      currentScreen: () => displayedScreen.current,
      setMicMuted: (value: boolean) => {
        if (!current()) return;
        const mute = value || userMute.current;
        if (browserControls.current) browserControls.current.mute(mute);
        else try { convRef.current.setMuted(mute); } catch {}
      },
      endSession: stop, startAgent: (next: string) => { void startRef.current?.(next); },
    };
    const volume = (on: boolean) => {
      setRelayAudio(on);
      if (browserControls.current) { if (!on) browserControls.current.silence?.(); }
      else try { convRef.current.setVolume({ volume: on ? 1 : 0 }); } catch {}
    };
    let onlineAssistant = false;
    // In a phone browser there is no on-device speech in her voice, so the agent hears and answers every turn
    // itself (one Saudi voice). The phone-only wake gate and local readouts run in the native app.
    const assistant = def.mode === 'assistant' && Platform.OS !== 'web' ? assistantInput({
      lang, male: voice === 'm', explicit: !wakeOnly, context: ctx, show: setLastReply, volume,
      speaking: setReading, listening: setAwaitingCommand,
      idle: () => { if (onlineAssistant && current() && useApp.getState().onlineWake !== 'allowed') stop(); },
    }) : null;
    input.current = assistant;
    const functions = toolsFor(def.clientTools, ctx);
    const allowedTools = Object.fromEntries(Object.entries(functions).map(([name, fn]) => [
      name, (params: Record<string, unknown>) => current() && (!assistant || assistant.allowReply())
        ? fn(params) : Promise.resolve('No app action requested.'),
    ]));
    const guidance = def.mode === 'assistant' ? (Platform.OS === 'web' ? webAssistantGuide : assistantGuide) : bookingTurnGuide;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (my !== runId.current) return;
      if (!perm.granted) throw new Error('mic');
      let k: string | undefined;
      let agentId = persona.agentId;
      let voiceOnly = false;
      // The appointment is held in the neighbourhood the phone is in, so learn it before the call opens.
      if (def.serverSession) await neighbourhoodWithin(8000);
      if (my !== runId.current) return;
      if (def.serverSession) {
        const abort = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const deadline = new Promise<never>((_, reject) => {
            // A sleeping web server can take most of a minute to wake on its first request.
            timer = setTimeout(() => { abort.abort(); reject(new Error('booking offline')); }, Platform.OS === 'web' ? 60000 : 18000);
          });
          const session = await Promise.race([api.start(voice, lang, invitation, abort.signal), deadline]);
          if (my !== runId.current) return;
          k = session.k;
          agentId = session.agent_id;
          server.current = { k };
        } catch (error) {
          if (my !== runId.current) return;
          if (key !== 'booking-call' || (error instanceof ApiError && error.status < 500)) throw error;
          voiceOnly = true;
          agentId = getAgent('app-assistant').personas[voice].agentId;
          console.warn('[voice] booking service unavailable');
        } finally { if (timer) clearTimeout(timer); }
      }
      if (my !== runId.current) return;
      let nativeFinished = false;
      let voiceJoined = false;
      const connected = (conversationId: string) => {
        if (!current()) return;
        voiceJoined = true;
        if (!k) { setStatus('connected'); return; }
        const call = k;
        api.bind(call, conversationId).then(() => {
          if (!current()) return;
          setStatus('connected');
          watchLocation(call);
        }).catch(() => { if (current()) { stop(); setStatus('error'); } });
      };
      const message = (who: 'u' | 'a', value: string) => {
        // Voice direction tags ([happy], [slowly]…) shape her delivery; they are never shown as words.
        const text = value.replace(/\[[^\]\n]{1,40}\]/g, ' ').replace(/\s{2,}/g, ' ').trim();
        if (!current() || !text) return;
        if (assistant) {
          if (who === 'u') { assistant.receive(text, false); return; }
          if (!assistant.allowReply()) return;
        }
        const last = useApp.getState().lines.at(-1);
        if (last?.who === who && normalized(last.text) === normalized(text)) return;
        addLine({ who, text });
        if (who === 'u') followLanguage(text);
        else {
          setLastReply(text);
          if (/أقرأ لك الخطة|read you the plan/i.test(text)) { setPlanShown(true); if (k) void syncPlan(k, false); }
        }
      };
      const tool = (name: string) => {
        const act = def.afterServerTool?.[name];
        if (current() && act && k) void syncPlan(k, act === 'confirmPlan');
      };
      const audio = nativeCallAudio;
      let localBookingStarted = false;
      const startPhoneBooking = () => {
        if (!audio || !current() || localBookingStarted) return;
        localBookingStarted = true;
        clearServer();
        setBookingRetry(null); setBrowserSpeaking(false);
        const controls = phoneBooking({ id: 'booking-' + my, lang, male: voice === 'm',
          current, message, ended: stop, showPlan: () => setPlanShown(true), speaking: setReading, inputIssue: setInputIssue });
        browserControls.current = controls;
        closeListener.current = () => {
          controls.end();
          if (browserControls.current === controls) browserControls.current = null;
          closeListener.current = null;
        };
        setPhoneBookingActive(true);
        statusNow.current = 'connected'; setStatus('connected');
        void controls.start();
      };
      let ownedControls: VoiceControls | null = null;
      let releaseWakePreference: (() => void) | undefined;
      const openWebCall = (autoStart: boolean) => {
        const nativeOpening = !assistant && !!audio && !!k && (lang === 'ar' || lang === 'en');
        setBookingRetry({
          agentId, lang, autoStart, voiceOnly, guidance,
          greeting: nativeOpening ? screeningGreeting((ar, en) => tx(lang, ar, en), voice === 'm') : undefined,
          male: voice === 'm',
          rideSearch: nativeOpening ? (period, speaking) => phoneBooking({
            id: 'ride-' + my, lang, male: voice === 'm', transportSearch: { period },
            current, message, ended: stop, speaking, inputIssue: setInputIssue, showPlan: () => setPlanShown(true),
          }) : undefined,
          allowScheduling: nativeOpening ? async id => {
            await api.bind(k!, id);
            if (current()) watchLocation(k!);
          } : undefined,
          allowReply: assistant?.allowReply,
          invoke: assistant ? async (name, params) => {
            if (!Object.hasOwn(allowedTools, name)) throw new Error('Unsupported app tool');
            return allowedTools[name](params);
          } : undefined,
          register: controls => {
            if (controls ? current() && !localBookingStarted : browserControls.current === ownedControls) browserControls.current = controls;
            ownedControls = controls;
            if (!controls) releaseWakePreference?.();
          },
          connected: nativeOpening ? () => { if (current()) { voiceJoined = true; setStatus('connected'); } } : id => {
            onlineAssistant = !!assistant;
            connected(id);
          },
          message, tool,
          starting: () => { if (current()) { setMutedState(false); setStatus('connecting'); } },
          speaking: value => { if (current()) setBrowserSpeaking(value); },
          failed: () => {
            if (!current()) return;
            if (!assistant && audio && !voiceJoined) { startPhoneBooking(); return; }
            if (voiceJoined) { finish(); return; }
            setBrowserSpeaking(false); setStatus('error');
          },
          ended: () => { if (current()) finish(); },
        });
      };
      if (assistant && Platform.OS === 'ios' && audio?.listen) {
        const id = 'assistant-' + my;
        let closed = false;
        const handoff = (words?: string) => {
          if (!current() || closed) return;
          close();
          if (words) queued.current.push(words);
          statusNow.current = 'connecting';
          setStatus('connecting');
          openWebCall(true);
        };
        const heard = audio.addListener('command', event => {
          if (current() && !closed && event.id === id && assistant.receive(event.text, false)) handoff(event.text);
        });
        const unavailable = (issue: Exclude<InputIssue, null>) => {
          if (!current() || closed) return;
          close(); setInputIssue(issue); statusNow.current = 'error'; setStatus('error');
        };
        // An unavailable device recognizer can still leave a perfectly healthy microphone.
        // Standby may transfer audio to the online recognizer only after the person opts in.
        let onForeground: { remove(): void } | undefined;
        const recover = (issue: Exclude<InputIssue, null>) => {
          if (!current() || closed) return;
          if (AppState.currentState !== 'active') {
            // An iOS permission sheet can temporarily make the app inactive.
            // Resume the same attempt when the sheet closes, unless the session was stopped.
            onForeground?.remove();
            onForeground = AppState.addEventListener('change', state => {
              if (state === 'active') { onForeground?.remove(); onForeground = undefined; recover(issue); }
            });
            return;
          }
          if (!wakeOnly) { handoff(); return; }
          unavailableWakeLocale.current = lang;
          const { handsFree, onlineWake } = useApp.getState();
          if (!handsFree) { stop(); return; }
          if (onlineWake === 'allowed') {
            handoff();
            releaseWakePreference = useApp.subscribe(s => {
              if (current() && (!s.handsFree || s.onlineWake !== 'allowed')) stop();
            });
            return;
          }
          unavailable(issue);
          if (onlineWake !== 'ask') return;
          Alert.alert(tx(lang, 'تبين تفعّلين النداء الصوتي عبر الإنترنت؟', 'Enable online wake listening?'),
            tx(lang, 'تعذّر التعرّف على الكلام بالجهاز. إذا سمحتي، يرسل عون صوت الميكروفون إلى ElevenLabs عشان يسمع «يا رفيدة» وأوامرك والتطبيق مفتوح. تقدرين توقفينه من الإعدادات.', 'Device recognition is unavailable. With your permission, Aoun sends microphone audio to ElevenLabs to hear the wake phrase and your commands while the app is open. You can turn this off in Settings.'), [
              { text: tx(lang, 'الآن لا', 'Not now'), style: 'cancel', onPress: () => { if (current()) useApp.getState().set({ onlineWake: 'off' }); } },
              { text: tx(lang, 'تفعيل', 'Enable'), onPress: () => {
                if (current() && useApp.getState().handsFree) useApp.getState().set({ onlineWake: 'allowed' });
              } },
            ]);
        };
        const ended = audio.addListener('recognizerEnded', event => {
          if (event.id === id) recover('unavailable');
        });
        const close = () => {
          if (closed) return;
          closed = true;
          onForeground?.remove();
          heard.remove(); ended.remove();
          void audio.stopListener(id).catch(() => {});
          if (closeListener.current === close) closeListener.current = null;
          if (browserControls.current === controls) browserControls.current = null;
        };
        const controls: VoiceControls = {
          end: close, mute: muted => { void audio.pauseListener(id, muted).catch(() => {}); }, send: handoff,
        };
        browserControls.current = controls;
        closeListener.current = close;
        if (wakeOnly && unavailableWakeLocale.current === lang && useApp.getState().onlineWake === 'allowed') {
          recover('unavailable');
          return;
        }
        const listening = await audio.listen(id, langInfo(lang).speech).catch(() => false);
        if (!current() || closed) return;
        if (listening) { statusNow.current = 'connected'; setStatus('connected'); }
        else recover(await audio.speechPermission().catch(() => '') === 'denied' ? 'permission' : 'unavailable');
        return;
      }
      if ((assistant && Platform.OS === 'ios' && nativeCallAudio) || (key === 'booking-call' && (Platform.OS === 'ios' || (voiceOnly && Platform.OS !== 'web')))) {
        if (voiceOnly && audio && !assistant) { startPhoneBooking(); return; }
        openWebCall(!voiceOnly);
        if (voiceOnly) setStatus('error');
        return;
      }
      const failNative = (signalFailure: boolean) => {
        if (!current() || nativeFinished || voiceJoined) return;
        nativeFinished = true;
        try { convRef.current.endSession(); } catch {}
        setStatus('error');
        // On the web there is no second (WebView) call to fall back to: a late native connection
        // and a fallback call would otherwise both speak.
        if (!signalFailure || !k || key !== 'booking-call' || Platform.OS === 'web') { clearServer(); return; }
        // No conversation has bound this booking yet. Reuse it for an explicit WebSocket retry.
        openWebCall(false);
      };
      convRef.current.startSession({
        agentId,
        overrides: { agent: { language: lang as never } },
        clientTools: allowedTools,
        onConnect: ({ conversationId }) => {
          if (nativeFinished || !current()) return;
          if (assistant) volume(false);
          else volume(true);
          connected(conversationId);
          try { convRef.current.sendContextualUpdate(guidance); } catch {}
        },
        onMessage: m => { if (!nativeFinished) message((m.role ?? m.source) === 'user' ? 'u' : 'a', m.message || ''); },
        onAgentToolResponse: e => { if (!nativeFinished) tool((e as { tool_name?: string }).tool_name ?? ''); },
        onDisconnect: () => { if (current() && !nativeFinished) finish(); },
        onError: msg => {
          console.warn('[agent]', key, msg);
          failNative(/signal|peer connection|pc connection|negotiation|timed out/i.test(msg));
        },
      });
      setTimeout(() => { if (statusNow.current === 'connecting') failNative(true); }, 20000);
    } catch (e) {
      console.warn('[agent] could not start', key, e);
      if (current()) {
        if (key === 'booking-call') {
          if (e instanceof ApiError && e.status === 401) setBookingError('session');
          else if (e instanceof ApiError && e.status === 429) setBookingError('busy');
          else if (invitation && e instanceof ApiError && [403, 404, 409, 410].includes(e.status)) setBookingError('invitation');
          else if (e instanceof Error && e.message === 'mic') setBookingError('microphone');
        }
        clearServer(); setStatus('error'); setActive(def);
      }
    }
  }, [active, stop, finish, syncPlan, watchLocation, followLanguage]);

  useEffect(() => { startRef.current = start; }, [start]);

  const send = useCallback((text: string) => {
    if (input.current && !input.current.receive(text, true)) return;
    useApp.getState().addLine({ who: 'u', text });
    if (statusNow.current !== 'connected') { queued.current.push(text); return; }
    try { deliver(text); } catch {}
  }, [deliver]);

  useEffect(() => () => { clearServer(); closeListener.current?.(); input.current?.close(); }, []);

  const value = useMemo<SessionApi>(() => ({
    active, status, bookingRetry, bookingError, inputIssue, phoneBookingActive, speaking: reading || (bookingRetry ? browserSpeaking : conv.isSpeaking && (active?.mode !== 'assistant' || relayAudio)), awaitingCommand, muted, lastReply, planShown, endedCount, start, stop, setMuted, send,
  }), [active, status, bookingRetry, bookingError, inputIssue, phoneBookingActive, reading, relayAudio, awaitingCommand, browserSpeaking, conv.isSpeaking, muted, lastReply, planShown, endedCount, start, stop, setMuted, send]);

  return <Ctx.Provider value={value}>
    {children}
    {bookingRetry?.allowReply && <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1 }}>
      <NativeVoiceCall call={bookingRetry} showButton={false} />
    </View>}
  </Ctx.Provider>;
}
