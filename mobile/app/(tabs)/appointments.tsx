// «مواعيدي»: the coming visit (booked in Sehhaty) and the visits that already have a result.
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, ICON } from '../../src/ui/Icon';
import { Button, Card, Circle, Pill, Row, Segments, Txt } from '../../src/ui/kit';
import { useReadable } from '../../src/ui/useReadable';
import { C, themed } from '../../src/theme';
import { useT, when } from '../../src/i18n';
import { useApp } from '../../src/store';
import { api, refresh } from '../../src/api';
import { placeName } from '../../src/data/plan';
import type { Records } from '../../src/types';

export default function Appointments() {
  const { t, lang, locale, pick } = useT();
  const { T } = useT();
  const insets = useSafeAreaInsets();
  const plan = useApp((s) => s.plan);
  const me = useApp((s) => s.me);
  const [seg, setSeg] = useState<'next' | 'past'>('next');
  const [rec, setRec] = useState<Records | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const load = useCallback(() => {
    setNow(Date.now());
    setBusy(true);
    Promise.all([refresh().catch(() => {}), api.records().then(setRec).catch(() => {})]).finally(() => setBusy(false));
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const slot = plan?.slot ?? null;
  const startsAt = slot ? new Date(slot.iso).getTime() : 0;
  useFocusEffect(useCallback(() => {
    const remaining = startsAt - now;
    if (remaining <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(remaining, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [startsAt, now]));
  const upcoming = startsAt > now ? slot : null;
  const awaitingResults = plan?.case_status === 'completed' && plan.attended_slot_at && !plan.result_ids?.length;
  // Past visits: one per day and place, from the results the doctors entered.
  const past = Object.values((rec?.records ?? []).reduce<Record<string, NonNullable<Records['records']>[number][]>>((acc, r) => {
    const k = r.taken_at.slice(0, 10) + r.facility.id; (acc[k] = acc[k] || []).push(r); return acc;
  }, {})).sort((a, b) => b[0].taken_at.localeCompare(a[0].taken_at));

  const historyLines = past.map(group => when(group[0].taken_at, locale, { day: 'numeric', month: 'long', year: 'numeric' }) + '، ' + pick(group[0].facility as never, 'name'));
  if (awaitingResults) historyLines.unshift(T('تم الحضور، بانتظار نتيجة الفحص', 'Visit attended, awaiting the screening result'));
  useReadable([...(seg === 'past'
    ? (historyLines.length ? historyLines.slice(0, 1) : [T('ما عندك مواعيد سابقة', 'No previous visits')])
    : upcoming ? [plan?.confirmed ? t('confirmed') : T('بانتظار التأكيد', 'Waiting to confirm'), when(upcoming.iso, locale), placeName(upcoming, t, lang)]
      : [T('ما عندك موعد قادم', 'No upcoming visit')])]);

  const empty = (title: string, sub: string) => (
    <View style={s.empty}>
      <Circle size={120} bg={C.mintSoft}><Icon d={ICON.calendar} size={48} color={C.teal} width={1.6} /></Circle>
      <Txt size={19} weight="800" center>{title}</Txt>
      <Txt size={14} color={C.inkSoft} center>{sub}</Txt>
      <View style={{ alignSelf: 'stretch', gap: 8, marginTop: 6 }}>
        <Button title={T('احجزي موعد', 'Book a visit')} onPress={() => router.push('/booking')} icon={<Icon d={ICON.calendar} size={16} color={C.white} />} />
        {me?.calls_ok !== false && <Button title={T('خلّي رُفيدة ترتّبه لك', 'Let Rufaida arrange it')} tone="ghost" onPress={() => router.push('/incoming')} icon={<Icon d={ICON.phone} size={16} />} />}
      </View>
    </View>
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingTop: insets.top + 16, paddingHorizontal: 20, paddingBottom: 200, gap: 14 }}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Txt size={32} weight="800">{T('مواعيدي', 'My appointments')}</Txt>
      <Segments items={[{ key: 'next', label: T('القادمة', 'Upcoming') }, { key: 'past', label: T('السابقة', 'Previous') }]} value={seg} onChange={setSeg} />

      {seg === 'next' && (upcoming ? (
        <Card style={{ gap: 8 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Pill text={plan?.confirmed ? '✓ ' + t('confirmed') : T('بانتظار التأكيد', 'Waiting to confirm')} tone={plan?.confirmed ? 'mint' : 'amber'} />
            {upcoming.cost && <Pill text={upcoming.cost.free ? T('مجاني · صحتي', 'Free · Sehhaty') : t('youPay', { n: upcoming.cost.you_pay })} tone="gray" />}
          </Row>
          <Txt size={24} weight="800">{when(upcoming.iso, locale, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}</Txt>
          <Txt size={14} color={C.inkSoft}>{when(upcoming.iso, locale, { day: 'numeric', month: 'long' })} · {lang === 'ar' ? plan!.screening_ar : plan!.screening_en}</Txt>
          <View style={s.dash} />
          <Row gap={8}><Icon d={ICON.pin} size={16} color={C.inkSoft} /><Txt size={14} style={{ flex: 1 }} lines={1}>{placeName(upcoming, t, lang)}</Txt></Row>
          {upcoming.doctor && <Row gap={8}><Icon d={ICON.people} size={16} color={C.inkSoft} /><Txt size={14} style={{ flex: 1 }} lines={1}>{pick(upcoming.doctor as never, 'name')} · {pick(upcoming.doctor as never, 'clinic')}</Txt></Row>}
          {!!plan?.sehhaty_ref && <Row gap={8}><Icon d={ICON.check} size={16} color={C.inkSoft} /><Txt size={13} color={C.inkSoft}>{T('رقم الموعد في صحتي', 'Sehhaty ref')} {plan.sehhaty_ref}</Txt></Row>}
          <Row gap={8} style={{ marginTop: 8 }}>
            <View style={{ flex: 1 }}><Button title={t('viewPlan')} onPress={() => router.push('/plan')} /></View>
            <View style={{ flex: 1 }}><Button title={T('غيّري الموعد', 'Change')} tone="ghost" onPress={() => router.push('/booking')} /></View>
          </Row>
        </Card>
      ) : empty(T('ما عندك موعد قادم', 'No upcoming visit'), T('احجزي فحصك المبكر بنفسك، أو خلّي رُفيدة ترتّبه لك في مكالمة قصيرة.', 'Book your check-up yourself, or let Rufaida arrange it in a short call.')))}

      {seg === 'past' && awaitingResults && plan.attended_slot_at && (
        <Card style={{ gap: 8 }}>
          <Pill text={T('تم الحضور', 'Attendance confirmed')} tone="mint" />
          <Txt size={18} weight="800">{lang === 'ar' ? plan.screening_ar : plan.screening_en}</Txt>
          <Txt size={14} color={C.inkSoft}>{when(plan.attended_slot_at, locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Txt>
          <Txt size={14}>{T('بانتظار نتيجة الفحص', 'Waiting for your screening result')}</Txt>
        </Card>
      )}
      {seg === 'past' && (past.length ? past.map((g) => (
        <Pressable key={g[0].id} onPress={() => router.push('/notebook?seg=results')} accessibilityRole="button">
          <Card style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt size={16} weight="800">{when(g[0].taken_at, locale, { day: 'numeric', month: 'long', year: 'numeric' })}</Txt>
              <Pill text={T(`${g.length} نتيجة`, `${g.length} results`)} tone="mint" />
            </Row>
            <Row gap={8}><Icon d={ICON.pin} size={15} color={C.inkSoft} /><Txt size={14} color={C.inkSoft} style={{ flex: 1 }} lines={1}>{pick(g[0].facility as never, 'name')}</Txt></Row>
            <Row gap={4}><Txt size={13} weight="700" color={C.teal}>{T('شوفي النتائج', 'See results')}</Txt><Icon d={lang === 'ar' ? ICON.chevronLeft : ICON.chevronRight} size={15} color={C.teal} /></Row>
          </Card>
        </Pressable>
      )) : awaitingResults ? null : empty(T('ما عندك مواعيد سابقة', 'No previous visits'), T('بعد فحصك تطلع زيارتك هنا مع نتيجتها وملاحظات الطبيب.', 'After your check-up, the visit shows here with its result and the doctor\'s notes.')))}
    </ScrollView>
  );
}

const s = themed(() => StyleSheet.create({
  empty: { alignItems: 'center', gap: 10, paddingTop: 20 },
  dash: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(14,46,69,.2)', marginVertical: 6 },
}));
