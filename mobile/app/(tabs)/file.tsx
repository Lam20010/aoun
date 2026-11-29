// «ملفي»: who you are in Sehhaty (masked), your care plan, and everything in your health file.
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, ICON } from '../../src/ui/Icon';
import { Card, Circle, Row, Txt } from '../../src/ui/kit';
import { useReadable } from '../../src/ui/useReadable';
import { C, themed, GRAD, tile } from '../../src/theme';
import { useT } from '../../src/i18n';
import { useApp } from '../../src/store';
import { demoFirstName } from '../../src/data/profile';

export default function MyFile() {
  const { t, rtl, lang } = useT();
  const { T } = useT();
  const insets = useSafeAreaInsets();
  const me = useApp((s) => s.me);
  const voice = useApp((s) => s.voice);
  const seh = me?.sehhaty;
  const name = (lang === 'ar' ? seh?.name_ar || seh?.first_name_ar : seh?.name_en || seh?.first_name_en) || demoFirstName(me?.gender ?? voice, lang);
  useReadable([T('ملفي', 'My file'), name]);

  const tiles = [
    { k: 'record', title: t('record'), icon: ICON.file, bg: '#0F2638', ink: C.teal, to: '/record' },
    { k: 'meds', title: t('meds'), icon: ICON.pill, bg: '#372C15', ink: '#FFCB70', to: '/meds' },
    { k: 'notebook', title: T('فحوصاتي ونتائجي', 'Tests & results'), icon: ICON.chart, bg: '#151537', ink: '#9B9BD4', to: '/notebook' },
  ];
  const rows = [
    { k: 'messages', title: t('messages'), icon: ICON.chat, to: '/messages' },
    { k: 'family', title: t('family'), icon: ICON.people, to: '/family' },
    { k: 'avatar', title: T('شكل مساعدتي', 'My assistant\'s look'), icon: ICON.heart, to: '/avatar' },
    { k: 'settings', title: t('settings'), icon: ICON.sliders, to: '/settings' },
  ];
  const go = rtl ? ICON.chevronLeft : ICON.chevronRight;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingTop: insets.top + 16, paddingHorizontal: 20, paddingBottom: 200, gap: 14 }}>
      <Txt size={32} weight="800">{T('ملفي', 'My file')}</Txt>

      {/* identity from Sehhaty, masked */}
      <Card style={{ gap: 6 }} onPress={() => router.push('/settings')}>
        <Row gap={12}>
          <View style={s.initial}><Txt size={22} weight="800" color={C.white}>{name.slice(0, 1)}</Txt></View>
          <View style={{ flex: 1 }}>
            <Txt size={17} weight="800" lines={1}>{name}</Txt>
            <Txt size={13} color={C.inkSoft}>{seh ? `${lang === 'ar' ? seh.id_type_ar : seh.id_type_en}: ${seh.id_masked}` : ''}</Txt>
          </View>
          <Icon d={go} size={18} color={C.muted} />
        </Row>
        <Row gap={6}><Icon d={ICON.check} size={14} color={C.teal} /><Txt size={12} weight="700" color={C.teal}>{T('مربوط بحسابك في صحتي', 'Linked to your Sehhaty account')}</Txt></Row>
      </Card>

      {/* care plan banner */}
      <Pressable onPress={() => router.push('/care')} accessibilityRole="button">
        <LinearGradient colors={GRAD.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.plan}>
          <Row gap={6}><Txt size={20} weight="800" color={C.white}>{t('carePlan')}</Txt><Icon d={go} size={18} color="#59C2F9" /></Row>
          <Txt size={14} color="#D6EEFC">{t('carePlanSub')}</Txt>
        </LinearGradient>
      </Pressable>

      <Txt size={19} weight="800" style={{ marginTop: 4 }}>{T('ملفي الصحي', 'Health file')}</Txt>
      <Row gap={10} style={{ alignItems: 'stretch' }}>
        {tiles.map((x) => (
          <Pressable key={x.k} style={{ flex: 1 }} onPress={() => router.push(x.to as never)} accessibilityRole="button">
            <Card style={s.tile}>
              <Txt size={15} weight="800" lines={2}>{x.title}</Txt>
              <Circle size={46} bg={tile(x.bg, x.ink)[0]} style={{ alignSelf: rtl ? 'flex-start' : 'flex-end' }}><Icon d={x.icon} size={22} color={tile(x.bg, x.ink)[1]} /></Circle>
            </Card>
          </Pressable>
        ))}
      </Row>

      <Txt size={19} weight="800" style={{ marginTop: 4 }}>{T('أخرى', 'Other')}</Txt>
      <Card style={{ paddingVertical: 4 }}>
        {rows.map((x, i) => (
          <Pressable key={x.k} onPress={() => router.push(x.to as never)} accessibilityRole="button" style={[s.row, i < rows.length - 1 && s.rowLine]}>
            <Row gap={12}>
              <Circle size={40} bg={tile("#0F2638", C.teal)[0]}><Icon d={x.icon} size={18} color={C.teal} /></Circle>
              <Txt size={16} weight="600" style={{ flex: 1 }}>{x.title}</Txt>
              <Icon d={go} size={18} color={C.muted} />
            </Row>
          </Pressable>
        ))}
      </Card>
    </ScrollView>
  );
}

const s = themed(() => StyleSheet.create({
  initial: { width: 52, height: 52, borderRadius: 14, backgroundColor: C.teal, alignItems: 'center', justifyContent: 'center' },
  plan: { borderRadius: 22, padding: 20, gap: 6 },
  tile: { minHeight: 130, justifyContent: 'space-between', gap: 10 },
  row: { paddingVertical: 12 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: C.line },
}));
