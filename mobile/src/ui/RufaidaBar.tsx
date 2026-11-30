// «قولي يا رفيدة وأنا أسمعك»: رُفيدة (or رفيد) above the tabs on every main screen, in the prototype's teal-to-blue
// pill. It shows her real state: listening (sound bars moving, ring pulsing), speaking, connecting, or off. Tapping
// it starts a listening turn; tapping her face opens the full assistant.
import { useEffect, useState } from 'react';
import { Animated, Easing, Linking, Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { Avatar } from './Avatar';
import { Row, Txt } from './kit';
import { appAssistant } from '../agents/appAssistant';
import { useT } from '../i18n';
import { useApp } from '../store';
import { C, GRAD, themed } from '../theme';
import { useAgentSession } from '../voice/AgentSession';

/** Her state, shared by the bar, the home card and the tab. */
export function useRufaida() {
  const { t, T } = useT();
  const voice = useApp((s) => s.voice);
  const handsFree = useApp((s) => s.handsFree);
  const set = useApp((s) => s.set);
  const session = useAgentSession();
  const mine = session.active?.key === appAssistant.key;
  const live = mine && session.status === 'connected';
  const name = t(voice === 'f' ? 'female' : 'male');
  // Whether the microphone is allowed, so the bar can tell "reconnecting" apart from "off".
  const [mic, setMic] = useState(false);
  useEffect(() => {
    let alive = true;
    getRecordingPermissionsAsync().then((p) => { if (alive) setMic(!!p?.granted); }).catch(() => {});
    return () => { alive = false; };
  }, [handsFree, session.status]);
  const permissionLabel = !mine ? null : session.inputIssue === 'permission'
    ? T('فعّلي التعرّف على الكلام من الإعدادات', 'Enable Speech Recognition in Settings')
    : session.inputIssue === 'unavailable' ? T('تشغيل الاستماع من جديد', 'Restart listening') : null;
  const listenNow = async () => {
    if (session.inputIssue === 'permission') { await Linking.openSettings(); return; }
    if (mine && live) { session.send(voice === 'm' ? 'يا رفيد' : 'يا رفيدة'); return; }
    if (mine && session.status === 'connecting') return;
    const permission = await requestRecordingPermissionsAsync().catch(() => null);
    if (!permission?.granted) {
      if (permission && !permission.canAskAgain) await Linking.openSettings();
      return;
    }
    setMic(true);
    set({ handsFree: true });
    void session.start(appAssistant.key);
  };
  /** Say something to her: sent now if she is connected, or as soon as she connects. */
  const ask = (text: string) => {
    const v = text.trim(); if (!v) return;
    if (!session.active) void session.start(appAssistant.key);
    session.send(v);  // queued until she connects
  };
  const mode: 'speaking' | 'listening' | 'connecting' | 'error' | 'off' =
    live ? (session.speaking ? 'speaking' : 'listening') : mine && session.status === 'connecting' ? 'connecting'
      : mine && session.status === 'error' ? 'error' : handsFree && mic ? 'connecting' : 'off';
  return { name, mode, mine, live, permissionLabel, awaitingCommand: session.awaitingCommand, handsFree, listenNow, ask, lastReply: mine ? session.lastReply : null, speaking: live && session.speaking };
}

/** Sound bars that keep moving: gently when she is waiting, strongly when listening or speaking. */
export function Waves({ mode, color = '#FFFFFF', height = 18 }: { mode: string; color?: string; height?: number }) {
  const [bars] = useState(() => [0, 1, 2, 3, 4].map(() => new Animated.Value(0.35)));
  const strong = mode === 'listening' || mode === 'speaking';
  useEffect(() => {
    const speed = mode === 'speaking' ? 260 : strong ? 420 : 900;
    const loops = bars.map((v, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 110),
      Animated.timing(v, { toValue: strong ? 1 : 0.6, duration: speed, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.3, duration: speed, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ])));
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [mode, strong, bars]);
  return (
    <View style={[s.waves, { height }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {bars.map((v, i) => <Animated.View key={i} style={[s.wave, { height, backgroundColor: color, transform: [{ scaleY: v }] }]} />)}
    </View>
  );
}

/** Her face with a ring that breathes, faster while she is live. */
export function LiveAvatar({ size = 40, mode, ring = 'rgba(255,255,255,.55)' }: { size?: number; mode: string; ring?: string }) {
  const [pulse] = useState(() => new Animated.Value(0));
  const on = mode === 'listening' || mode === 'speaking';
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: on ? 1300 : 2400, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    pulse.setValue(0); loop.start();
    return () => loop.stop();
  }, [on, pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, on ? 1.45 : 1.25] });
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [on ? 0.8 : 0.45, 0] });
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, borderWidth: 2, borderColor: ring, opacity, transform: [{ scale }] }]} />
      <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', borderWidth: 2, borderColor: '#FFFFFF' }}>
        <Avatar size={size - 4} talking={mode === 'speaking'} />
      </View>
      <View style={[s.status, { backgroundColor: on ? '#34C759' : mode === 'connecting' ? '#E2D36B' : '#B8C7C9' }]} />
    </View>
  );
}

export function RufaidaBar() {
  const { t, rtl } = useT();
  const r = useRufaida();
  // Her last answer shows briefly above the bar, until it is tapped away or 9 seconds pass.
  const [hidden, setHidden] = useState<string | null>(null);
  const reply = r.lastReply && r.lastReply !== hidden ? r.lastReply : null;
  useEffect(() => {
    if (!r.lastReply) return;
    const last = r.lastReply;
    const id = setTimeout(() => setHidden(last), 9000);
    return () => clearTimeout(id);
  }, [r.lastReply]);

  const label = r.permissionLabel ?? (r.mode === 'listening' ? (r.awaitingCommand ? t('yourTurn') : t('rbListen', { n: r.name })) : r.mode === 'speaking' ? t('rbReply')
    : r.mode === 'connecting' ? t('connecting') : r.mode === 'error' ? t('couldNotCall') : t('rbTap', { n: r.name }));

  return (
    <View style={{ marginHorizontal: 12, gap: 8 }}>
      {!!reply && r.mine && (
        <Pressable onPress={() => setHidden(reply)} style={[s.bubble, { alignSelf: rtl ? 'flex-end' : 'flex-start' }]} accessibilityRole="text">
          <Txt size={14} lines={4}>{reply}</Txt>
        </Pressable>
      )}
      <LinearGradient colors={GRAD.brand} start={{ x: rtl ? 1 : 0, y: 0 }} end={{ x: rtl ? 0 : 1, y: 0 }} style={s.bar}>
        <Row gap={10}>
          <Pressable onPress={() => void r.listenNow()} style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={label}
            accessibilityHint={r.mine ? t('hfTitle', { n: r.name }) : undefined}>
            <Row gap={10}>
              <Waves mode={r.mode} />
              <Txt size={15} weight="500" color="#FFFFFF" lines={1} style={{ flex: 1 }}>{label}</Txt>
            </Row>
          </Pressable>
          <Pressable onPress={() => router.push('/assistant')} hitSlop={6} accessibilityRole="button" accessibilityLabel={t('assistantMenu')}>
            <LiveAvatar size={40} mode={r.mode} />
          </Pressable>
        </Row>
      </LinearGradient>
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  bar: { borderRadius: 30, paddingVertical: 8, paddingHorizontal: 14, minHeight: 56, justifyContent: 'center',
    shadowColor: '#173F42', shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  waves: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  wave: { width: 3, borderRadius: 2 },
  status: { position: 'absolute', bottom: 0, right: 0, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: '#FFFFFF' },
  bubble: { maxWidth: '88%', backgroundColor: C.card, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10,
    shadowColor: '#173F42', shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
}));

// Screens that show the bar themselves (the tabs), or where it would get in the way (calls, chats, the game).
const OWN_BAR = ['/home', '/appointments', '/wellbeing', '/file', '/notebook', '/meds'];
const NO_BAR = ['/', '/welcome', '/incoming', '/call', '/assistant', '/consult', '/messages', '/game'];

/** رُفيدة's bar floating at the bottom of every other screen, so she is visibly there all the time. */
export function FloatingRufaida() {
  const path = usePathname();
  const insets = useSafeAreaInsets();
  if (OWN_BAR.includes(path) || NO_BAR.includes(path)) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 10 }}>
      <RufaidaBar />
    </View>
  );
}
