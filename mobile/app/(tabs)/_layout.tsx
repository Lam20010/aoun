// Four tabs, like Sehhaty (الرئيسية · مواعيدي · عافيتي · ملفي), simpler. The agent bar floats above the
// tabs on every main screen except home, where it sits inline at the top.
import { Pressable, StyleSheet, View } from 'react-native';
import { Tabs, type BottomTabBarProps } from 'expo-router/tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { AssistantBar } from '../../src/ui/AssistantBar';
import { Icon, ICON } from '../../src/ui/Icon';
import { Txt } from '../../src/ui/kit';
import { useT } from '../../src/i18n';
import { C } from '../../src/theme';

const TABS: { name: string; ar: string; en: string; icon: string; also?: string[] }[] = [
  { name: 'home', ar: 'الرئيسية', en: 'Home', icon: ICON.home },
  { name: 'appointments', ar: 'مواعيدي', en: 'Appointments', icon: ICON.calendar },
  { name: 'wellbeing', ar: 'عافيتي', en: 'Well-being', icon: ICON.heart },
  { name: 'file', ar: 'ملفي', en: 'My file', icon: ICON.file, also: ['notebook', 'meds'] },
];

function Bar({ state, navigateToTab }: BottomTabBarProps) {
  const { lang, rtl } = useT();
  const insets = useSafeAreaInsets();
  const current = state.routes[state.index]?.name;
  const tabs = rtl ? [...TABS].reverse() : TABS;
  return (
    <View style={s.wrap} pointerEvents="box-none">
      <LinearGradient pointerEvents="none" colors={['rgba(22,22,22,0)', C.bg]} style={s.fade} />
      {current !== 'home' && <View style={{ marginBottom: 10 }}><AssistantBar /></View>}
      <View style={[s.bar, { paddingBottom: insets.bottom + 6 }]}>
        {tabs.map((tab) => {
          const route = state.routes.find((r) => r.name === tab.name);
          const on = current === tab.name || !!tab.also?.includes(current ?? '');
          return (
            <Pressable key={tab.name} onPress={() => route && navigateToTab(route.key)} style={s.item} accessibilityRole="tab" accessibilityState={{ selected: on }}>
              <View style={[s.inner, on && s.innerOn]}>
                <Icon d={tab.icon} color={on ? C.teal : C.inkSoft} size={23} />
                <Txt size={12} weight={on ? '800' : '600'} color={on ? C.teal : C.ink}>{lang === 'ar' ? tab.ar : tab.en}</Txt>
              </View>
            </Pressable>
          );
        })}
      </View>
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

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fade: { position: 'absolute', left: 0, right: 0, top: -24, bottom: 0 },
  bar: { flexDirection: 'row', backgroundColor: '#1C1C1C', paddingTop: 8, paddingHorizontal: 8 },
  item: { flex: 1, alignItems: 'center' },
  inner: { alignItems: 'center', gap: 3, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 30, minWidth: 84 },
  innerOn: { backgroundColor: '#0A0A0A' },
  icon: { width: 56, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
