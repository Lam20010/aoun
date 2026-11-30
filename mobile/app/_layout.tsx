import { useEffect } from 'react';
import { syncNeighbourhood } from '../src/here';
import { I18nManager, Platform, useColorScheme, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold,
  IBMPlexSansArabic_700Bold, useFonts } from '@expo-google-fonts/ibm-plex-sans-arabic';
import { Stack, router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { demoCallId } from '../src/notify';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AgentSessionProvider } from '../src/voice/AgentSession';
import { HandsFree } from '../src/voice/HandsFree';
import { FloatingRufaida } from '../src/ui/RufaidaBar';
import { api, refresh } from '../src/api';
import { applyScheme, C, scheme } from '../src/theme';
import { useApp } from '../src/store';

// Direction is handled per language inside the app (Arabic/Urdu right-to-left, others left-to-right),
// so the system layout direction is kept fixed.
I18nManager.allowRTL(false);
I18nManager.forceRTL(false);

// Keep the splash screen until the font is ready, so text never jumps from one font to another.
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fonts, fontError] = useFonts({ IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold, IBMPlexSansArabic_700Bold });
  const ready = fonts || !!fontError;
  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  // Follow the phone's light or dark setting; the screens remount with the new colours.
  const system = useColorScheme();
  const choice = useApp((s) => s.theme);
  const want = choice === 'system' ? (system === 'dark' ? 'dark' : 'light') : choice;
  // Switch the colours before anything below renders; the screens remount (key) and read them.
  if (scheme !== want) applyScheme(want);
  const mode = want;
  useEffect(() => { SystemUI.setBackgroundColorAsync(C.bg).catch(() => {}); }, [mode]);
  useEffect(() => { refresh().catch(() => {}); void syncNeighbourhood(); }, []);
  useEffect(() => {
    if (Platform.OS === 'web') return; // notifications exist on phones only
    const handled = new Set<string>();
    let active = true;
    const open = async (response: Notifications.NotificationResponse | null) => {
      if (!response || !active) return;
      const { identifier, content } = response.notification.request;
      if (handled.has(identifier)) return;
      handled.add(identifier);
      const ring = content.data?.invitation;
      if (content.data?.type === 'aoun_call' && typeof ring === 'string') {
        try {
          await api.callInvitation(ring);
          if (active) router.replace({ pathname: '/incoming', params: { invitation: ring } });
        } catch { /* The inbox remains accessible if the invitation has expired. */ }
      } else if (identifier === demoCallId && active) {
        router.replace({ pathname: '/incoming', params: { intro: '1' } });
      }
      if (active && Notifications.getLastNotificationResponse()?.notification.request.identifier === identifier) {
        Notifications.clearLastNotificationResponse();
      }
    };
    const sub = Notifications.addNotificationResponseReceivedListener(response => { void open(response); });
    void open(Notifications.getLastNotificationResponse());
    return () => { active = false; sub.remove(); };
  }, []);
  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <AgentSessionProvider>
        <HandsFree />
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <View key={mode} style={{ flex: 1, backgroundColor: C.bg }}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'fade' }}>
          <Stack.Screen name="incoming" options={{ statusBarStyle: 'light', animation: 'fade', gestureEnabled: false }} />
          <Stack.Screen name="call" options={{ statusBarStyle: 'light', animation: 'fade', gestureEnabled: false }} />
          <Stack.Screen name="settings" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="assistant" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="welcome" options={{ animation: 'fade', gestureEnabled: false }} />
          <Stack.Screen name="game" options={{ animation: 'fade' }} />
        </Stack>
        <FloatingRufaida />
        </View>
      </AgentSessionProvider>
    </SafeAreaProvider>
  );
}
