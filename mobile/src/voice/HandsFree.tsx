// Hands-free: when the person turns it on in Settings and allows the microphone, the in-app assistant (رُفيدة or
// رفيد) listens for as long as the app is open in the foreground. She can open any screen and read it aloud
// ("افتحي أدويتي واقريها"). Leaving the app, starting a booking call, or switching the setting off stops the
// microphone. If the connection drops, it reconnects with a growing pause so a fault never loops.
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { usePathname } from 'expo-router';
import { getRecordingPermissionsAsync } from 'expo-audio';
import { appAssistant } from '../agents/appAssistant';
import { useApp } from '../store';
import { useAgentSession } from './AgentSession';

const QUIET_SCREENS = ['/incoming', '/call', '/welcome'];

export function HandsFree() {
  const on = useApp((s) => s.handsFree);
  const onlineWake = useApp(s => s.onlineWake);
  const session = useAgentSession();
  const path = usePathname();
  const fails = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const state = useRef({ on, session, path });
  useEffect(() => { state.current = { on, session, path }; });

  useEffect(() => {
    const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
    const quiet = () => QUIET_SCREENS.some((p) => state.current.path.startsWith(p));
    const ensure = async () => {
      // In a phone browser she answers when tapped; a background session there could talk over a call.
      if (Platform.OS === 'web') return;
      const { on: enabled, session: s } = state.current;
      if (quiet() && s.active?.key === appAssistant.key) { s.stop(); return; }
      if (enabled && !s.inputIssue && s.status === 'error' && s.active?.key === appAssistant.key) { s.stop(); return; }  // ends → effect runs again
      if (!enabled || AppState.currentState !== 'active' || quiet() || s.active) return;
      const perm = await getRecordingPermissionsAsync().catch(() => null);
      if (!perm?.granted) return;
      clear();
      timer.current = setTimeout(() => {
        const now = state.current;
        if (!now.on || now.session.active || quiet() || AppState.currentState !== 'active') return;
        void now.session.start(appAssistant.key, undefined, undefined, true);
      }, Math.min(30000, 800 * 2 ** fails.current));
    };
    const sub = AppState.addEventListener('change', (next) => {
      const s = state.current.session;
      if (next === 'background' && s.active?.key === appAssistant.key) s.stop();
      if (next === 'active') void ensure();
    });
    void ensure();
    return () => { sub.remove(); clear(); };
  }, [on, path, session.active, session.endedCount, session.status]);

  // Count failures so reconnects slow down; a working session resets the count.
  useEffect(() => {
    if (session.status === 'connected') fails.current = 0;
    if (session.status === 'error') fails.current = Math.min(fails.current + 1, 6);
  }, [session.status]);

  const previousOnline = useRef(onlineWake);
  useEffect(() => {
    if (previousOnline.current !== onlineWake && onlineWake === 'allowed' && session.inputIssue && session.active?.key === appAssistant.key) session.stop();
    previousOnline.current = onlineWake;
  }, [onlineWake, session]);

  const previouslyEnabled = useRef(on);
  useEffect(() => {
    if (previouslyEnabled.current && !on && session.active?.key === appAssistant.key) session.stop();
    previouslyEnabled.current = on;
  }, [on, session]);

  return null;
}
