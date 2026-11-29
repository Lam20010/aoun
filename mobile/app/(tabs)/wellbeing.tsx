// «عافيتي»: today's walking, the district challenge, the calm and game corners, and short awareness.
import { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, ICON } from '../../src/ui/Icon';
import { Card, Circle, Row, Txt } from '../../src/ui/kit';
import { TipSheet } from '../../src/ui/TipSheet';
import { useReadable } from '../../src/ui/useReadable';
import { C, themed, GRAD, tile, scheme } from '../../src/theme';
import { useT } from '../../src/i18n';
import { useApp } from '../../src/store';
import { api } from '../../src/api';
import { freshDay, GAME0 } from '../../src/data/game';
import { L, Tip, tipsFor } from '../../src/data/awareness';
import type { DistrictNews, Walks } from '../../src/types';

export default function Wellbeing() {
  const { t, rtl, lang, pick } = useT();
  const { T } = useT();
  const insets = useSafeAreaInsets();
  const plan = useApp((s) => s.plan);
  const game = useApp((s) => s.game);
  const [walks, setWalks] = useState<Walks | null>(null);
  const [news, setNews] = useState<DistrictNews | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setBusy(true);
    Promise.all([api.walks().then(setWalks).catch(() => {}), api.district().then((d) => setNews(d as never)).catch(() => {})]).finally(() => setBusy(false));
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const tips = useMemo(() => tipsFor(plan?.screening), [plan?.screening]);
  const challenge = news?.interventions.find((x) => x.kind === 'challenge');
  const pts = freshDay(game ?? GAME0(''), '').pts;
  const week = walks?.week_minutes ?? 0, goal = walks?.goal_minutes || 150;
  const left = Math.max(0, goal - week);
  useReadable([T('عافيتي', 'Well-being'), T(`مشيتي ${week} دقيقة هالأسبوع من ${goal}`, `${week} of ${goal} walking minutes this week`)]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingTop: insets.top + 16, paddingBottom: 200, gap: 14 }}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Txt size={32} weight="800" style={{ paddingHorizontal: 20 }}>{T('عافيتي', 'Well-being')}</Txt>

      {/* daily activity */}
      <View style={s.pad}>
        <Card style={{ gap: 12 }} onPress={() => router.push('/walk')}>
          <Row gap={12}>
            <Circle size={52} bg={tile("#0F2638", C.teal)[0]}><Icon d={ICON.walk} size={24} color={C.teal} /></Circle>
            <View style={{ flex: 1 }}>
              <Txt size={24} weight="800">{T(`${week} دقيقة`, `${week} min`)}</Txt>
              <Txt size={13} color={C.inkSoft}>{left ? T(`باقي ${left} دقيقة لهدف الأسبوع`, `${left} min to this week's goal`) : T('حققتي هدف الأسبوع 👏', 'Weekly goal reached 👏')}</Txt>
            </View>
            <Txt size={13} weight="700" color={C.teal}>{T('ابدئي المشي', 'Start a walk')}</Txt>
          </Row>
          <View style={s.track}><View style={[s.fill, { width: `${Math.min(100, (week / goal) * 100)}%`, alignSelf: rtl ? 'flex-end' : 'flex-start' }]} /></View>
          <Row style={{ justifyContent: 'space-between' }}>
            {[[T('اليوم', 'Today'), T(`${walks?.today_minutes ?? 0} د`, `${walks?.today_minutes ?? 0} min`), ICON.clock, '#372C15', '#FFCB70'],
              [T('الهدف', 'Goal'), T(`${goal} د/أسبوع`, `${goal} min/wk`), ICON.check, '#0F2638', C.teal],
              [T('ممشى الحي', 'Walkway'), T('قريب منك', 'Near you'), ICON.pin, '#151537', '#9B9BD4']].map(([k, v, ic, bg0, ink0]) => { const [bg, ink] = tile(bg0, ink0); return (
              <Row key={k} gap={8}><Circle size={34} bg={bg}><Icon d={ic} size={16} color={ink} /></Circle><View><Txt size={12} weight="700" color={ink}>{k}</Txt><Txt size={13}>{v}</Txt></View></Row>
            ); })}
          </Row>
        </Card>
      </View>

      {/* district challenge */}
      {challenge && (
        <Pressable style={s.pad} onPress={() => router.push('/game')} accessibilityRole="button">
          <LinearGradient colors={GRAD.brand} style={s.camp}>
            <Txt size={12} weight="700" color="#D5EFE8">{T('من وزارة الصحة لحيّك', 'From the Ministry for your district')}</Txt>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt size={20} weight="800" color={C.white}>{pick(challenge as never, 'title')}</Txt>
              <Txt size={18} weight="800" color="#D5EFE8">{challenge.progress}/{challenge.goal}</Txt>
            </Row>
            <View style={[s.track, { backgroundColor: 'rgba(255,255,255,.2)' }]}><View style={[s.fill, { backgroundColor: '#96D7C6', width: `${(challenge.progress ?? 0) / (challenge.goal || 1) * 100}%`, alignSelf: rtl ? 'flex-end' : 'flex-start' }]} /></View>
            <Txt size={13} color="#E3F3EE">{T('كل موعد ومشي ومساعدة جار تحسب للحي · انضمي', 'Every visit, walk and neighbour helped counts · join in')}</Txt>
          </LinearGradient>
        </Pressable>
      )}

      {/* corners */}
      <Row gap={12} style={s.pad}>
        {[{ k: 'game', title: t('game'), sub: T(`${pts} عملة`, `${pts} coins`), icon: ICON.game, bg: '#162837', to: '/game' },
          { k: 'needle', title: t('needle'), sub: t('needleSub'), icon: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', bg: '#372C15', to: '/game?mode=calm' }].map((x) => (
          <Pressable key={x.k} style={{ flex: 1 }} onPress={() => router.push(x.to as never)} accessibilityRole="button">
          <Card style={[s.corner, { backgroundColor: tile(x.bg, C.ink)[0], borderColor: tile(x.bg, C.ink)[0] }]}>
            <Circle size={40}><Icon d={x.icon} size={19} color={C.teal} /></Circle>
            <Txt size={16} weight="800" style={{ marginTop: 12 }}>{x.title}</Txt>
            <Txt size={12} color={C.inkSoft} lines={2}>{x.sub}</Txt>
          </Card>
          </Pressable>
        ))}
      </Row>

      {/* awareness */}
      <Txt size={21} weight="800" style={{ paddingHorizontal: 20, marginTop: 6 }}>{T('توعية', 'Health awareness')}</Txt>
      <View style={[s.pad, { gap: 10 }]}>
        {tips.map((x0) => { const [bg, ink] = tile(x0.c, x0.ink); const x = { ...x0, ink }; return (
          <Card key={x.key} style={{ backgroundColor: bg, borderColor: bg }} onPress={() => setTip(x0)}>
            <Row gap={12}>
              <View style={s.tipIcon}><Icon d={x.icon} size={20} color={x.ink} /></View>
              <View style={{ flex: 1 }}>
                <Txt size={11} weight="700" color={x.ink}>{L(x.tag, lang)}</Txt>
                <Txt size={16} weight="800" lines={2}>{L(x.title, lang)}</Txt>
              </View>
              <Icon d={rtl ? ICON.chevronLeft : ICON.chevronRight} size={18} color={x.ink} />
            </Row>
          </Card>
        ); })}
      </View>
      <TipSheet tip={tip} onClose={() => setTip(null)} />
    </ScrollView>
  );
}

const s = themed(() => StyleSheet.create({
  pad: { paddingHorizontal: 20 },
  track: { height: 8, borderRadius: 4, backgroundColor: C.line, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.teal, borderRadius: 4 },
  camp: { borderRadius: 22, padding: 18, gap: 8 },
  corner: { minHeight: 130 },
  tipIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: scheme === 'dark' ? 'rgba(0,0,0,.28)' : 'rgba(255,255,255,.75)', alignItems: 'center', justifyContent: 'center' },
}));
