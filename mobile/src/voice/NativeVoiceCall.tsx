import { ScreeningConversation, screeningAnswer } from './screeningConversation';
import { langInfo, tx } from '../i18n';
import { normalized } from './turns';
import { detectLang } from './detectLang';
import { speakOnPhone, stopPhoneSpeech } from '../tools/app';
import { bookingPlayback } from './bookingPlayback';
import { requireOptionalNativeModule } from 'expo';
import { useEffect, useRef, useState } from 'react';
import { callColors as B, R } from '../theme';
import { Txt } from '../ui/kit';
import { AppState, Pressable, View } from 'react-native';
import type { RetryCall } from './BookingVoiceRetry';

type AudioEvents = {
  command: (e: { id: string; text: string }) => void;
  recognizerEnded: (e: { id: string }) => void;
  samples: (e: { id: string; data: string; rms: number }) => void;
  playing: (e: { id: string; value: boolean }) => void;
  interrupted: (e: { id: string }) => void;
};
interface CallAudio {
  speechPermission(): Promise<'authorized' | 'denied' | 'undetermined'>;
  listen(id: string, language: string): Promise<boolean>;
  stopListener(id: string): Promise<void>;
  pauseListener(id: string, paused: boolean): Promise<void>;
  addListener<K extends keyof AudioEvents>(event: K, handler: AudioEvents[K]): { remove(): void };
  start(id: string, inputRate: number, outputRate: number): Promise<void>;
  play(id: string, base64: string): Promise<void>;
  interrupt(id: string): Promise<void>;
  stop(id: string): Promise<void>;
}
export const nativeCallAudio = requireOptionalNativeModule<CallAudio>('AounCallAudio');
let nextSession = 0;

function pcmRate(format: string | undefined) {
  const match = /^pcm_(8000|16000|22050|24000|32000|44100|48000)$/.exec(format ?? '');
  if (!match) throw new Error('Unsupported call audio format');
  return Number(match[1]);
}

export function NativeVoiceCall({ call, showButton }: { call: RetryCall; showButton: boolean }) {
  const connect = useRef<() => void>(() => {});
  const [mic, setMic] = useState<'waiting' | 'quiet' | 'signal' | 'muted'>('waiting');
  const restartMic = useRef<() => void>(() => {});
  const ar = call.lang === 'ar';
  useEffect(() => {
    const audio = nativeCallAudio!;
    let sid = '';
    let socket: WebSocket | null = null;
    let muted = false;
    let hasSignal = false;
    let playing = false;
    let inputRate = 16000;
    let outputRate = 16000;
    let lastSignal = 0;
    let greeted = false;
    let spokenLang = call.lang;
    let introduction: ScreeningConversation | undefined;
    let handlePatient: (text: string, typed: boolean) => void = () => {};
    let schedulingReady = false;
    let transport: ReturnType<NonNullable<RetryCall['rideSearch']>> | undefined;
    let readingOffer = false;
    let sawFrames = false;
    let lastInterruption = -1;
    let localSpeech = 0;
    let resumeCaptureAt = 0;
    let silentFrame = '';
    // The server's end-of-turn detector expects a continuous PCM clock, including
    // while the phone speaks. Never forward microphone content during that time.
    const silence = (encoded: string) => {
      const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
      if (silentFrame.length !== encoded.length || !silentFrame.endsWith('A' + '='.repeat(padding))) {
        silentFrame = 'A'.repeat(encoded.length - padding) + '='.repeat(padding);
      }
      return silentFrame;
    };
    let booking: ReturnType<typeof bookingPlayback> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    function end() {
      const oldId = sid;
      sid = '';
      transport?.end(); transport = undefined; readingOffer = false;
      booking?.close();
      if (localSpeech) { localSpeech = 0; void stopPhoneSpeech().catch(() => {}); }
      clearTimeout(deadline);
      clearTimeout(quiet);
      if (oldId) void audio.stop(oldId).catch(() => {});
      const ws = socket;
      socket = null;
      ws?.close();
    }
    function failed() {
      end();
      call.failed();
    }
    function watchMic() {
      clearTimeout(quiet);
      setMic(muted ? 'muted' : 'waiting');
      hasSignal = false;
      lastSignal = 0;
      if (!muted && !playing && !localSpeech && !readingOffer) quiet = setTimeout(() => { if (sid) setMic('quiet'); }, 9000);
    }
    restartMic.current = () => {
      if (!sid) return;
      const id = sid;
      watchMic();
      void audio.start(id, inputRate, outputRate).catch(() => { if (sid === id) failed(); });
    };
    function send(event: object) {
      if (socket?.readyState === 1) socket.send(JSON.stringify(event));
    }
    const capture = audio.addListener('samples', e => {
      if (!sid || e.id !== sid || socket?.readyState !== 1) return;
      const suppress = muted || !!localSpeech || readingOffer || Date.now() < resumeCaptureAt;
      send({ user_audio_chunk: suppress ? silence(e.data) : e.data });
      if (!sawFrames) { sawFrames = true; console.info('[voice] native microphone streaming'); }
      if (!suppress && !playing && e.rms > 0.004 && Date.now() - lastSignal > 400) {
        if (!hasSignal) console.info('[voice] native microphone measured sound');
        hasSignal = true;
        lastSignal = Date.now();
        setMic('signal');
        clearTimeout(quiet);
        quiet = setTimeout(() => { if (sid && !muted) setMic('quiet'); }, 9000);
      }
    });
    const playback = audio.addListener('playing', e => {
      if (e.id !== sid) return;
      playing = e.value;
      call.speaking(playing);
      watchMic();
    });
    const interrupted = audio.addListener('interrupted', e => { if (e.id === sid) { end(); call.ended(); } });
    const foreground = AppState.addEventListener('change', value => {
      if (value === 'background' && sid) { end(); call.ended(); }
    });

    function start() {
      if (sid) return;
      const id = String(++nextSession);
      sid = id;
      greeted = false;
      spokenLang = call.lang;
      introduction = call.greeting ? new ScreeningConversation((ar, en) => tx(spokenLang, ar, en, call.male), !!call.male) : undefined;
      schedulingReady = !introduction;
      playing = false;
      sawFrames = false;
      muted = false;
      resumeCaptureAt = 0;
      lastInterruption = -1;
      setMic('waiting');
      call.starting();
      const ws = new WebSocket('wss://api.elevenlabs.io/v1/convai/conversation?agent_id=' + encodeURIComponent(call.agentId), ['convai']);
      console.info('[voice] starting native audio call');
      socket = ws;
      deadline = setTimeout(() => { if (sid === id) failed(); }, 12000);
      ws.onopen = () => {
        if (sid !== id) return;
        console.info('[voice] call socket opened');
        send({ type: 'conversation_initiation_client_data', ...(call.lang === 'ar' ? {} : { conversation_config_override: { agent: { language: call.lang } } }) });
      };
      const play = (pcm: string) => { if (sid === id) void audio.play(id, pcm).catch(() => { if (sid === id) failed(); }); };
      function speakLocally(text: string, finished?: () => void) {
        const utterance = ++nextSession;
        if (localSpeech) void stopPhoneSpeech().catch(() => {});
        localSpeech = utterance;
        call.speaking(true);
        const done = () => {
          if (sid !== id || localSpeech !== utterance) return;
          localSpeech = 0; resumeCaptureAt = Date.now() + 200; call.speaking(false); watchMic(); finished?.();
        };
        void speakOnPhone(text.replace(/^\s*[•*-]\s*/gm, ''), langInfo(spokenLang).speech).then(done, done);
      }
      let conversationId = '';
      handlePatient = (text, typed) => {
        const words = normalized(text);
        if (!words) return;
        if (!typed) call.message('u', text);
        if (transport) {
          send({ type: 'user_activity' });
          transport.send(text);
          return;
        }
        if (schedulingReady) {
          booking?.answer();
          if (typed) send({ type: 'user_message', text });
          return;
        }
        if (!introduction || !conversationId) return;
        const language = detectLang(text);
        if (language === 'ar' || language === 'en') spokenLang = language;
        else if (language) {
          // The hosted agent handles the additional supported languages, including screening history and consent.
          introduction = undefined;
          void call.allowScheduling!(conversationId).then(() => {
            if (sid !== id) return;
            schedulingReady = true;
            send({ type: 'contextual_update', text: call.guidance + ' Continue in ' + language + '. No appointment search or booking has been authorized.' });
            send({ type: 'user_message', text });
          }).catch(() => { if (sid === id) failed(); });
          return;
        }
        const { yes, no, stop } = screeningAnswer(words);
        const reply = introduction.reply(words, yes, no, stop);
        if (reply !== undefined) {
          send({ type: 'user_activity' });
          call.message('a', reply);
          const finished = introduction.phase === 'closed' ? () => { end(); call.ended(); } : undefined;
          speakLocally(reply, finished);
          return;
        }
        if (introduction.ride && call.rideSearch) {
          transport = call.rideSearch(introduction.time ?? 'any', on => { readingOffer = on; if (!on) resumeCaptureAt = Date.now() + 200; call.speaking(on); watchMic(); });
          introduction = undefined;
          void transport.start();
          return;
        }
        const context = 'The patient agreed to look for a screening visit. ' +
          (introduction.ride ? 'They want a ride. ' : '') + (introduction.time ? 'They prefer ' + introduction.time + '. ' : '') +
          'Continue from scheduling now. Look up a real option. Ask for confirmation of the exact slot before booking.';
        introduction = undefined;
        void call.allowScheduling!(conversationId).then(() => {
          if (sid !== id) return;
          schedulingReady = true;
          send({ type: 'contextual_update', text: context });
          send({ type: 'user_message', text: spokenLang === 'ar' ? 'إيه، شوفي لي موعد يناسبني.' : 'Yes, please look for a suitable appointment.' });
        }).catch(() => {
          if (sid !== id) return;
          const message = call.lang === 'ar' ? 'ما قدرت أوصل لخدمة المواعيد الحين. تقدرين تشوفين المواعيد من التطبيق.' : 'I couldn’t reach scheduling just now. You can check Appointments in the app.';
          call.message('a', message); speakLocally(message, () => { end(); call.ended(); });
        });
      };
      booking = call.allowReply ? undefined : bookingPlayback({
        play, caption: text => call.message('a', text),
        context: text => send({ type: 'contextual_update', text }),
        speak: speakLocally,
      });
      const seenTranscripts = new Set<number>();
      const answeredTools = new Set<string>();
      let ready: Promise<void> | undefined;
      ws.onmessage = async ({ data }) => {
        if (sid !== id || typeof data !== 'string') return;
        try {
          const e = JSON.parse(data);
          switch (e.type) {
            case 'conversation_initiation_metadata': {
              if (ready) break;
              const m = e.conversation_initiation_metadata_event;
              if (!m?.conversation_id) throw new Error('Missing conversation');
              conversationId = m.conversation_id;
              inputRate = pcmRate(m.user_input_audio_format ?? 'pcm_16000');
              outputRate = pcmRate(m.agent_output_audio_format);
              console.info('[voice] configuring native microphone', inputRate, outputRate);
              ready = audio.start(id, inputRate, outputRate);
              await ready;
              if (sid !== id) return;
              clearTimeout(deadline);
              send({ type: 'contextual_update', text: call.guidance });
              if (call.greeting) {
                call.message('a', call.greeting);
                speakLocally(call.greeting);
                send({ type: 'contextual_update', text: 'The phone is conducting the opening locally. Stay silent and do not run tools until the phone says the patient agreed to a search.' });
              }
              watchMic();
              call.connected(m.conversation_id);
              break;
            }
            case 'audio': {
              const a = e.audio_event;
              if (!schedulingReady || !ready || !a?.audio_base_64 || (call.allowReply && !call.allowReply())) break;
              await ready;
              if (sid !== id || (a.event_id ?? Infinity) <= lastInterruption) break;
              if (booking && Number.isFinite(a.event_id)) booking.audio(a.event_id, a.audio_base_64);
              else play(a.audio_base_64);
              if (!greeted && sid === id) { greeted = true; console.info('[voice] native speaker received audio'); }
              break;
            }
            case 'interruption':
              lastInterruption = Math.max(lastInterruption, e.interruption_event?.event_id ?? -1);
              booking?.interrupt(lastInterruption);
              await audio.interrupt(id);
              break;
            case 'user_transcript':
              if (normalized(e.user_transcription_event?.user_transcript ?? '')) {
                const turnId = e.user_transcription_event.event_id;
                if (turnId != null && seenTranscripts.has(turnId)) break;
                if (turnId != null) seenTranscripts.add(turnId);
                console.info('[voice] spoken turn transcribed');
                handlePatient(e.user_transcription_event.user_transcript, false);
              }
              break;
            case 'agent_response': {
              if (!schedulingReady) break;
              const reply = e.agent_response_event;
              const text = reply?.agent_response?.replace(/\[[\p{L}\p{M}\p{N}_\s]+\](?!\()/gu, '').trim();
              if (text && booking && Number.isFinite(reply.event_id)) booking.text(reply.event_id, text);
              else if (text) call.message('a', text);
              break;
            }
            case 'agent_tool_response':
              if (schedulingReady && e.agent_tool_response?.tool_name) call.tool(e.agent_tool_response.tool_name);
              break;
            case 'client_tool_call': {
              const { tool_call_id, tool_name, parameters } = e.client_tool_call;
              if (!tool_call_id || answeredTools.has(tool_call_id)) break;
              answeredTools.add(tool_call_id);
              let result: string | void = 'App control unavailable for this turn.';
              let failed = true;
              if (call.invoke && call.allowReply?.()) {
                try { result = await call.invoke(tool_name, parameters ?? {}); failed = false; } catch {}
              }
              if (sid === id) send({ type: 'client_tool_result', tool_call_id, result: result ?? 'done', is_error: failed });
              break;
            }
            case 'ping': send({ type: 'pong', event_id: e.ping_event.event_id }); break;
            case 'conversation_end': end(); call.ended(); break;
            case 'error': failed(); break;
          }
        } catch (error) {
          if (sid !== id) return;
          const code = error instanceof Error ? error.name : 'invalid_event';
          console.warn('[voice] native call event failed', code);
          failed();
        }
      };
      ws.onerror = event => {
        if (sid !== id) return;
        const message = String((event as { message?: string }).message ?? '');
        console.warn('[voice] socket connection failed', /429/.test(message) ? 'rate limited' : /403|401/.test(message) ? 'authorization' : 'transport');
        failed();
      };
      ws.onclose = ({ code }) => {
        if (sid !== id) return;
        end();
        if (code === 1000 && greeted) call.ended(); else call.failed();
      };
    }
    connect.current = start;
    call.register({ end, silence: () => { if (sid && playing) void audio.interrupt(sid).catch(() => {}); }, mute: value => { if (muted && !value) resumeCaptureAt = Date.now() + 200; muted = value; watchMic(); }, send: text => handlePatient(text, true) });
    if (call.autoStart) start();
    return () => {
      end();
      call.register(null);
      capture.remove(); playback.remove(); interrupted.remove(); foreground.remove();
    };
  }, [call]);

  if (call.allowReply) return null;
  return <View style={{ alignItems: 'center' }}>
    {showButton && <Pressable accessibilityRole="button" onPress={() => connect.current()}
      style={{ backgroundColor: B.surface, borderRadius: R.pill, paddingHorizontal: 20, paddingVertical: 10 }}>
      <Txt size={15} weight="500" color={B.accent}>{call.voiceOnly
        ? (ar ? 'تكلّمي مع المساعدة الصوتية' : 'Talk to the voice assistant')
        : (ar ? 'إعادة الاتصال' : 'Retry call')}</Txt>
    </Pressable>}
    {!showButton && mic === 'quiet' && <View accessibilityLiveRegion="polite"><Txt size={14} color={B.secondary} center>
      {ar ? 'تقدرين تردّين بصوتك الحين. إذا تكلّمتي وما ظهر ردّك، جرّبي تشغيل الميكروفون من جديد.' : 'You can answer aloud now. If you spoke and no reply appeared, try restarting the microphone.'}
    </Txt></View>}
    {!showButton && mic === 'quiet' && <Pressable accessibilityRole="button" onPress={() => restartMic.current()} style={{ padding: 8 }}>
      <Txt size={15} weight="500" color={B.accent}>{ar ? 'إعادة تشغيل الميكروفون' : 'Restart microphone'}</Txt>
    </Pressable>}
    {!showButton && mic === 'signal' && <Txt size={13} color={B.accent}>{ar ? 'الميكروفون يلتقط الصوت' : 'Microphone picked up sound'}</Txt>}
  </View>;
}
