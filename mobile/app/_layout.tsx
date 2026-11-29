import { useEffect } from 'react';
import { I18nManager } from 'react-native';
import { Stack, router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { demoCallId } from '../src/notify';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AgentSessionProvider } from '../src/voice/AgentSession';
import { api, refresh } from '../src/api';
import { C } from '../src/theme';

// Direction is handled per language inside the app (Arabic/Urdu right-to-left, others left-to-right),
// so the system layout direction is kept fixed.
I18nManager.allowRTL(false);
I18nManager.forceRTL(false);

export default function RootLayout() {
  useEffect(() => { refresh().catch(() => {}); }, []);
  useEffect(() => {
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
  return (
    <SafeAreaProvider>
      <AgentSessionProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'fade' }}>
          <Stack.Screen name="incoming" options={{ statusBarStyle: 'light', animation: 'fade', gestureEnabled: false }} />
          <Stack.Screen name="call" options={{ statusBarStyle: 'light', animation: 'fade', gestureEnabled: false }} />
          <Stack.Screen name="settings" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="assistant" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="welcome" options={{ animation: 'fade', gestureEnabled: false }} />
          <Stack.Screen name="game" options={{ animation: 'fade' }} />
        </Stack>
      </AgentSessionProvider>
    </SafeAreaProvider>
  );
}
