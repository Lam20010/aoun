import { useEffect, useMemo, useRef } from 'react';
import { C, R } from '../theme';
import { Txt } from '../ui/kit';
import { AppState, Pressable, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { t, type Lang } from '../i18n';
import { bookingTurnGuide } from './turns';
import { API_BASE } from '../config';

export type VoiceControls = {
  silence?: () => void;
  end: () => void;
  mute: (value: boolean) => void;
  send: (text: string) => void;
};
export type RetryCall = {
  agentId: string;
  guidance: string;
  greeting?: string;
  male?: boolean;
  rideSearch?: (period: 'morning' | 'evening' | 'any', speaking: (on: boolean) => void) => VoiceControls & { start: () => Promise<void> };
  allowScheduling?: (conversationId: string) => Promise<void>;
  allowReply?: () => boolean;
  invoke?: (name: string, params: Record<string, unknown>) => Promise<string | void>;
  voiceOnly: boolean;
  autoStart: boolean;
  lang: Lang;
  register: (controls: VoiceControls | null) => void;
  starting: () => void;
  connected: (id: string) => void;
  message: (who: 'u' | 'a', text: string) => void;
  speaking: (speaking: boolean) => void;
  tool: (name: string) => void;
  failed: () => void;
  ended: () => void;
};
const origin = new URL(API_BASE).origin;
const literal = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c');

// Only audio travels through WebKit. The booking key, patient token and tool results stay in the app.
function audioPage(agentId: string, lang: Lang, autoStart: boolean, voiceOnly: boolean) {
  // Metro generates this module from the installed browser SDK before collecting dependencies.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sdk: string = require('./browserSdk.generated');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    </head><body><script>${sdk.replace(/<\/script/gi, '<\\/script')}</script><script>
    let session, generation = 0, busy = false;
    const post = (type, value) => window.ReactNativeWebView.postMessage(JSON.stringify({type, value}));
    function stop() {
      ++generation;
      busy = false;
      const call = session;
      session = null;
      if (call) void call.endSession().catch(() => {});
    }
    window.voice = { start, end: stop, mute: v => session?.setMicMuted(v), send: text => {
      if (session?.isOpen()) { session.sendUserMessage(text); post('sent'); }
    }};
    window.addEventListener('pagehide', stop);
    async function start() {
      if (busy) return;
      busy = true;
      const attempt = ++generation;
      const emit = (type, value) => { if (attempt === generation) post(type, value); };
      let audioLogged = false, inputConfirmed = false, micSent = false, pongSeen = false;
      const fail = reason => {
        if (attempt !== generation) return;
        const description = String(reason?.message || reason || '').toLowerCase();
        const code = Number(reason?.code) || 0;
        const fault = ['notallowederror', 'notfounderror', 'notreadableerror', 'notsupportederror',
          'invalidstateerror', 'typeerror', 'securityerror', 'networkerror', 'aborterror'].find(v => v === String(reason?.name || '').toLowerCase()) || '';
        emit('diagnostic', { code, fault, network: /socket|network|connection/.test(description),
          worklet: /worklet|module|sampl/.test(description), missingSDK: !window.ElevenLabsClient?.Conversation,
          secure: window.isSecureContext, mic: !!navigator.mediaDevices?.getUserMedia });
        const category = /permission|notallowed|denied/.test(description) ? 'permission'
          : /audio|worklet|resampl|microphone/.test(description) ? 'audio'
          : /override|config/.test(description) ? 'configuration' : /timeout/.test(description) ? 'timeout' : 'connection';
        stop(); post('error', category);
      };
      emit('start');
      const timer = setTimeout(() => fail('timeout'), 28000);
      try {
        const client = window.ElevenLabsClient;
        if (attempt !== generation) return;
        const call = await client.Conversation.startSession({
          agentId: ${literal(agentId)}, connectionType: 'websocket',
          ...(${literal(lang)} === 'ar' ? {} : { overrides: {agent: {language: ${literal(lang)}}} }),
          ...(${voiceOnly} ? { clientTools: Object.fromEntries(['open_screen','read_screen','set_text_size','set_app_language','show_on_map','start_call'].map(k => [k, () => 'Unavailable during this voice-only call. No booking or app change was made.'])) } : {}),
          onAudio: chunk => { if (!audioLogged && chunk?.length) { audioLogged = true; emit('audio'); } },
          onIncomingEvent: e => {
            if (e.type === 'error') fail(e.error_event?.message || 'provider error');
          },
          onOutgoingEvent: e => {
            if (!micSent && e.user_audio_chunk?.length > 0) { micSent = true; emit('microphone'); }
          },
          onPing: () => { if (!pongSeen) { pongSeen = true; emit('heartbeat'); } },
          onVadScore: () => { if (!inputConfirmed) { inputConfirmed = true; emit('input'); } },
          onConnect: ({conversationId}) => { clearTimeout(timer); emit('connect', conversationId); },
          onDisconnect: details => {
            if (attempt !== generation) return;
            if (details?.reason === 'error' || !session) fail(details?.message || details?.reason);
            else { ++generation; session = null; post('end'); }
          },
          onError: fail,
          onMessage: m => emit(m.role === 'user' || m.source === 'user' ? 'user' : 'agent', m.message),
          onModeChange: m => emit('speaking', m.mode === 'speaking'),
          onAgentToolResponse: e => emit('tool', e.tool_name)
        });
        if (attempt !== generation) { await call.endSession(); return; }
        session = call;
        session.sendContextualUpdate(${literal(bookingTurnGuide)});
      } catch (err) { fail(err); } finally { clearTimeout(timer); }
    }
    post('ready');
    if (${autoStart}) void start();
    </script></body></html>`;
}

export function BookingVoiceRetry({ call, showButton }: { call: RetryCall; showButton: boolean }) {
  const view = useRef<WebView<object>>(null);
  const [voiceLabel, retryLabel] = call.lang === 'ar' ? ['تكلّمي مع المساعدة الصوتية', 'إعادة الاتصال'] : ['Talk to the voice assistant', t(call.lang, 'retry')];
  const source = useMemo(() => ({ html: audioPage(call.agentId, call.lang, call.autoStart, call.voiceOnly), baseUrl: origin + '/' }), [call]);
  useEffect(() => {
    function invoke(method: keyof VoiceControls, value?: boolean | string) {
      view.current?.injectJavaScript('window.voice?.' + method + '(' + (JSON.stringify(value) ?? '') + ');true;');
    }
    call.register({ end: () => invoke('end'), mute: v => invoke('mute', v), send: v => invoke('send', v) });
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') { invoke('end'); call.ended(); }
    });
    return () => { sub.remove(); call.register(null); };
  }, [call]);
  return <View>
    {showButton && <Pressable accessibilityRole="button" onPress={() => view.current?.injectJavaScript('window.voice?.start();true;')}
      style={{ alignSelf: 'center', backgroundColor: C.mintSoft, borderRadius: R.pill, paddingHorizontal: 20, paddingVertical: 10 }}>
      <Txt size={15} weight="500" color={C.tileInk}>{call.voiceOnly ? voiceLabel : retryLabel}</Txt>
    </Pressable>}
    <View style={{ height: 1, overflow: 'hidden' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <WebView<object> ref={view} source={source} style={{ backgroundColor: 'transparent' }}
      scrollEnabled={false} allowsInlineMediaPlayback mediaPlaybackRequiresUserAction={false}
      onShouldStartLoadWithRequest={r => r.url === 'about:blank' || r.url === origin + '/'}
      onContentProcessDidTerminate={() => { call.failed(); view.current?.reload(); }}
      onMessage={({ nativeEvent }) => {
        let event;
        try { event = JSON.parse(nativeEvent.data); } catch { return; }
        const v: unknown = event?.value;
        switch (event?.type) {
          case 'diagnostic': console.info('[voice] connection detail', JSON.stringify(v)); break;
          case 'ready': console.info('[voice] audio page ready'); break;
          case 'microphone': console.info('[voice] first microphone frame sent'); break;
          case 'heartbeat': console.info('[voice] provider heartbeat received'); break;
          case 'sent': console.info('[voice] typed turn sent'); break;
          case 'input': console.info('[voice] provider detected microphone input'); break;
          case 'audio': console.info('[voice] first agent audio received'); break;
          case 'start': console.info('[voice] websocket starting'); call.starting(); break;
          case 'connect': if (typeof v === 'string' && v) call.connected(v); break;
          case 'user': case 'agent': if (typeof v === 'string') call.message(event.type === 'user' ? 'u' : 'a', v); break;
          case 'tool': if (typeof v === 'string') call.tool(v); break;
          case 'speaking': call.speaking(v === true); break;
          case 'error': console.warn('[voice] websocket failed', v); call.failed(); break;
          case 'end': call.ended(); break;
        }
      }} />
    </View>
  </View>;
}
