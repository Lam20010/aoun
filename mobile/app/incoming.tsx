import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useAudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../src/i18n';
import { useApp } from '../src/store';
import { C, themed } from '../src/theme';
import { AounLogo } from '../src/ui/AounLogo';
import { Avatar } from '../src/ui/Avatar';
import { Icon, ICON } from '../src/ui/Icon';
import { Circle, Row, Txt } from '../src/ui/kit';
import { useAgentSession } from '../src/voice/AgentSession';

const chime = require('../assets/incoming-chime.wav');

export default function Incoming() {
  const { intro, invitation } = useLocalSearchParams<{ intro?: string; invitation?: string }>();
  const initial = intro === '1';
  const preferredVoice = useApp((s) => s.voice);
  const caller = initial ? 'f' : preferredVoice;
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const diameter = Math.min(width * 0.52, height * 0.24, 208);
  const session = useAgentSession();
  const player = useAudioPlayer(chime);
  const answered = useRef(false);
  const [pulse] = useState(() => new Animated.Value(0));
  const [reducedMotion, setReducedMotion] = useState(true);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then(v => { if (mounted) setReducedMotion(v); });
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => { mounted = false; listener.remove(); };
  }, []);

  useFocusEffect(useCallback(() => {
    answered.current = false;
    let played = false;
    const ring = () => {
      if (played || answered.current) return;
      played = true;
      player.play();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    };
    if (AppState.currentState === 'active') ring();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') ring();
      else player.pause();
    });
    // The chime is finite. Waiting on this screen never opens a microphone.
    return () => { listener.remove(); player.pause(); };
  }, [player]));

  useFocusEffect(useCallback(() => {
    if (reducedMotion) return;
    const animation = Animated.loop(Animated.timing(pulse, {
      toValue: 1, duration: 2400, easing: Easing.out(Easing.quad), useNativeDriver: true,
    }));
    animation.start();
    return () => { animation.stop(); pulse.setValue(0); };
  }, [pulse, reducedMotion]));

  const respond = (accept: boolean) => {
    if (answered.current) return;
    answered.current = true;
    player.pause();
    if (accept) {
      void session.start('booking-call', caller, invitation);
      router.replace({ pathname: '/call', params: { voice: caller, ...(initial ? { intro: '1' } : {}) } });
    } else if (!initial && router.canGoBack()) {
      router.back();
    } else {
      router.replace(useApp.getState().welcomed ? '/home' : '/welcome');
    }
  };

  return (
    <LinearGradient colors={['#062E48', '#0B3A55', '#002336']} style={[s.root, {
      paddingTop: insets.top + 15, paddingBottom: insets.bottom + 24,
    }]}>
      <StatusBar style="light" />
      <AounLogo background="dark" width={114} />
      <View style={s.caller}>
        <Txt size={16} color="#BDD8E9" center>{t('incoming')}</Txt>
        <Txt size={46} color={C.white} weight="800" center>{t(caller === 'f' ? 'female' : 'male')}</Txt>
        <View accessible={false} importantForAccessibility="no-hide-descendants"
          style={[s.portrait, { width: diameter, height: diameter }]}>
          <Animated.View style={[s.halo, {
            opacity: reducedMotion ? 0.35 : pulse.interpolate({ inputRange: [0, 1], outputRange: [0.64, 0] }),
            transform: [{ scale: reducedMotion ? 1.12 : pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.32] }) }],
          }]} />
          <View style={s.rim} />
          <View style={s.face}><Avatar voice={caller} size={diameter * 0.81} /></View>
        </View>
      </View>
      <Row style={s.actions}>
        {([true, false] as const).map(accept => (
          <Pressable key={String(accept)} accessibilityRole="button" accessibilityLabel={t(accept ? 'accept' : 'decline')}
            onPress={() => respond(accept)} style={({ pressed }) => [s.action, pressed && { opacity: 0.7 }]}>
            <Circle size={70} bg={accept ? '#47CE94' : '#DB4353'}>
              <View style={accept ? undefined : { transform: [{ rotate: '135deg' }] }}>
                <Icon d={ICON.phone} color={accept ? '#05392B' : C.white} size={29} width={2.2} />
              </View>
            </Circle>
            <Txt size={16} weight="600" color={C.white} center>{t(accept ? 'accept' : 'decline')}</Txt>
          </Pressable>
        ))}
      </Row>
    </LinearGradient>
  );
}

const s = themed(() => StyleSheet.create({
  root: { flex: 1, alignItems: 'center', paddingHorizontal: 24 },
  caller: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  portrait: { justifyContent: 'center', alignItems: 'center', marginTop: 22, marginBottom: 16 },
  halo: { ...StyleSheet.absoluteFill, borderRadius: 200, borderWidth: 1.4, borderColor: '#A2DFFF' },
  rim: { ...StyleSheet.absoluteFill, borderRadius: 200, borderWidth: 1, borderColor: '#57869E', backgroundColor: '#17475E' },
  face: { borderRadius: 150, overflow: 'hidden', backgroundColor: '#D8EDF7', borderWidth: 3, borderColor: '#98C6DC' },
  actions: { width: '100%', maxWidth: 360, justifyContent: 'space-around' },
  action: { alignItems: 'center', gap: 8, minWidth: 92 },
}));
