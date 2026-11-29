// Tabs like Sehhaty (الرئيسية · مواعيدي · عافيتي · ملفي) with رُفيدة in the middle, and her listening bar
// floating above the tabs on every main screen.
import { Pressable, StyleSheet, View } from 'react-native';
import { Tabs, type BottomTabBarProps } from 'expo-router/tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { LiveAvatar, RufaidaBar, useRufaida } from '../../src/ui/RufaidaBar';
import { Icon, ICON } from '../../src/ui/Icon';
import { Txt } from '../../src/ui/kit';
import { useT } from '../../src/i18n';
import { C, scheme, themed } from '../../src/theme';
import type { Key } from '../../src/i18n';

const TABS: { name: string; ar: string; en: string; key: Key; icon: string; also?: string[] }[] = [
  { name: 'home', ar: 'الرئيسية', en: 'Home', key: 'home', icon: ICON.home },
  { name: 'appointments', ar: 'مواعيدي', en: 'Appointments', key: 'svcAppointments', icon: ICON.calendar },
  { name: 'wellbeing', ar: 'عافيتي', en: 'Well-being', key: 'tabWell', icon: ICON.heart },
  { name: 'file', ar: 'ملفي', en: 'My file', key: 'tabFile', icon: ICON.file, also: ['notebook', 'meds'] },
];

function Bar({ state, navigateToTab }: BottomTabBarProps) {
  const { t, rtl } = useT();
  const insets = useSafeAreaInsets();
  const r = useRufaida();
  const current = state.routes[state.index]?.name;
  const item = (tab: (typeof TABS)[number]) => {
    const route = state.routes.find((x) => x.name === tab.name);
    const on = current === tab.name || !!tab.also?.includes(current ?? '');
    return (
      <Pressable key={tab.name} onPress={() => route && navigateToTab(route.key)} style={s.item} accessibilityRole="tab" accessibilityState={{ selected: on }}>
        <Icon d={tab.icon} color={on ? C.teal : C.muted} size={23} />
        <Txt size={11} weight={on ? '700' : '500'} color={on ? C.teal : C.muted}>{t(tab.key)}</Txt>
      </Pressable>
    );
  };
  const middle = (
    <Pressable key="rufaida" onPress={() => router.push('/assistant')} style={s.item} accessibilityRole="button" accessibilityLabel={r.name}>
      <LiveAvatar size={30} mode={r.mode} ring={C.teal} />
      <Txt size={11} weight="700" color={C.teal}>{r.name}</Txt>
    </Pressable>
  );
  const row = [item(TABS[0]), item(TABS[1]), middle, item(TABS[2]), item(TABS[3])];
  return (
    <View style={s.wrap} pointerEvents="box-none">
      <LinearGradient pointerEvents="none" colors={[scheme === 'dark' ? 'rgba(15,26,28,0)' : 'rgba(251,248,242,0)', C.bg]} style={s.fade} />
      <View style={{ marginBottom: 10 }}><RufaidaBar /></View>
      <View style={[s.bar, { paddingBottom: insets.bottom + 4, flexDirection: rtl ? 'row-reverse' : 'row' }]}>{row}</View>
    </View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs tabBar={(p) => <Bar {...p} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: C.bg } }}>
      <Tabs.Screen name="home" />
      <Tabs.Screen name="appointments" />
      <Tabs.Screen name="wellbeing" />
      <Tabs.Screen name="file" />
      <Tabs.Screen name="notebook" />
      <Tabs.Screen name="meds" />
    </Tabs>
  );
}

const s = themed(() => StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fade: { position: 'absolute', left: 0, right: 0, top: -28, bottom: 0 },
  bar: { backgroundColor: C.card, paddingTop: 8, paddingHorizontal: 6, borderTopWidth: 1, borderTopColor: C.line },
  item: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 4, minHeight: 50, justifyContent: 'center' },
}));
