// Home, an extension of Sehhaty in the prototype's colours: the Aoun logo and greeting, رُفيدة's card (what she is
// doing now and the five steps), the next appointment, the services grid, the district, a tip, and the neighbourhood.
import { useCallback, useMemo, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, ICON } from '../../src/ui/Icon';
import { LiveAvatar, Waves, useRufaida } from '../../src/ui/RufaidaBar';
import { Skyline } from '../../src/ui/Skyline';
import { TipSheet } from '../../src/ui/TipSheet';
import { HScroll } from '../../src/ui/HScroll';
import { Card, Circle, Row, Txt } from '../../src/ui/kit';
import { useReadable } from '../../src/ui/useReadable';
import { C, GRAD, LOGO_RATIO, R, logo, scheme, themed, tile } from '../../src/theme';
import { useT, when, type Key } from '../../src/i18n';
import { useApp } from '../../src/store';
import { api, refresh, type InboxMessage, type Journey } from '../../src/api';
import { placeName } from '../../src/data/plan';
import { demoFirstName } from '../../src/data/profile';
import { L, Tip, tipsFor } from '../../src/data/awareness';
import type { DistrictNews } from '../../src/types';

type Ev = { id: string; kind: string; start: string; title_ar: string; title_en: string; place_ar: string; place_en: string; bookable?: boolean };

// The services grid (like Sehhaty's), our own features included.
const SERVICES: { key: Key; icon: string; to: string }[] = [
  { key: 'svcAppointments', icon: ICON.calendar, to: '/appointments' },
  { key: 'svcArrange', icon: ICON.sliders, to: '/offers' },
  { key: 'svcFile', icon: ICON.file, to: '/record' },
  { key: 'svcResults', icon: ICON.chart, to: '/notebook?seg=results' },
  { key: 'svcMeds', icon: ICON.pill, to: '/meds' },
  { key: 'svcVitals', icon: ICON.pulse, to: '/vitals' },
  { key: 'svcVaccines', icon: ICON.syringe, to: '/vaccines' },
  { key: 'svcConsult', icon: ICON.video, to: '/consult' },
  { key: 'svcLeaves', icon: ICON.leave, to: '/leaves' },
  { key: 'svcFamily', icon: ICON.people, to: '/family' },
  { key: 'svcMessages', icon: ICON.chat, to: '/messages' },
  { key: 'svcWalk', icon: ICON.walk, to: '/walk' },
];

export default function Home() {
  const { t, rtl, lang, locale, pick } = useT();
  const insets = useSafeAreaInsets();
  const plan = useApp((s) => s.plan);
  const me = useApp((s) => s.me);
  const voice = useApp((s) => s.voice);
  const rufaida = useRufaida();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const [offline, setOffline] = useState(false);
  const [news, setNews] = useState<DistrictNews & { events?: Ev[] } | null>(null);
  const [journey, setJourney] = useState<Journey | null>(null);
  const [latest, setLatest] = useState<InboxMessage | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const load = useCallback(() => {
    setBusy(true);
    setNow(Date.now());
    refresh().then(() => setOffline(false)).catch(() => setOffline(true)).finally(() => setBusy(false));
    api.district().then((d) => setNews(d as never)).catch(() => {});
    api.journey().then(setJourney).catch(() => {});
    api.inbox().then((b) => setLatest(b.messages[0] ?? null)).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const slot = plan?.slot ?? null;
  const seh = me?.sehhaty;
  // The greeting follows the chosen gender: the demo person is حصة with رُفيدة and فهد with رفيد.
  const own = me?.gender === voice ? (lang === 'ar' || lang === 'ur' ? seh?.first_name_ar : seh?.first_name_en) : '';
  const name = own || demoFirstName(voice, lang);
  const tips = useMemo(() => tipsFor(plan?.screening).slice(0, 4), [plan?.screening]);
  const events = (news?.events ?? []).slice(0, 4);
  const stage = journey?.stage;
  const missed = stage === 'missed' && !slot;
  const invited = (stage === 'invited' || stage === 'due') && !slot;
  const campaign = latest?.campaign?.active ? latest : null;
  const dot = stage === 'invited' || stage === 'missed';

  useReadable([t('hello') + ' ' + name, slot ? t('homeNext') + ': ' + when(slot.iso, locale) : t('noBooking'),
    ...SERVICES.map((x) => t(x.key))]);

  const go = (to: string) => () => router.push(to as never);
  const asks = !slot ? [t('svcArrange'), t('bRide'), t('bWork')] : [t('homeNext'), t('svcResults')];
  const head = (title: string, more?: () => void) => (
    <Row style={s.secHead}>
      <Txt size={18} weight="700" style={{ flex: 1 }}>{title}</Txt>
      {more && <Pressable onPress={more} hitSlop={8} accessibilityRole="button"><Row gap={2}><Txt size={14} weight="600" color={C.teal}>{t('homeAll')}</Txt>
        <Icon d={rtl ? ICON.chevronLeft : ICON.chevronRight} size={16} color={C.teal} /></Row></Pressable>}
    </Row>
  );

  // Where the person is in the journey, as the prototype's five steps.
  const STEPS: Key[] = ['stInvite', 'stBook', 'stRemind', 'stVisit', 'stResult'];
  const soon = !!slot && !!now && new Date(slot.iso).getTime() - now < 36 * 3600e3;
  const done = stage === 'completed' || stage === 'closed' ? 4 : slot ? (soon ? 3 : 2) : 1;
  const say = missed ? t('rhMissed') : slot ? t('rhBooked', { w: when(slot.iso, locale, { weekday: 'long', hour: 'numeric', minute: '2-digit' }) })
    : stage === 'completed' ? t('rhDone') : invited ? t('rhDue') : t('rhHello');

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 190 }}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <View style={[s.top, { paddingTop: insets.top + 6 }]}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Image source={logo()} style={{ height: 38, width: 38 * LOGO_RATIO }} resizeMode="contain" accessibilityLabel={lang === 'ar' ? 'عون' : 'Aoun'} />
          <Row gap={4}>
            <Pressable onPress={go('/inbox')} accessibilityRole="button" accessibilityLabel={t('svcInbox')} hitSlop={6} style={s.iconBtn}>
              <Icon d={ICON.bell} size={21} color={C.headInk} />{dot && <View style={s.dot} />}</Pressable>
            <Pressable onPress={go('/settings')} accessibilityRole="button" accessibilityLabel={t('settings')} hitSlop={6} style={s.iconBtn}>
              <Icon d={ICON.sliders} size={20} color={C.headInk} /></Pressable>
          </Row>
        </Row>
        <Txt size={14} color={C.headSoft} lines={1} style={{ marginTop: 4 }}>{t('hello')} {name}{me ? '  ·  ' + pick(me as never, 'district') : ''}</Txt>
      </View>

      {offline && <Card style={{ marginHorizontal: 16, marginTop: 12, backgroundColor: C.amberBg, borderColor: C.amberBg }}><Txt size={14} color={C.amberInk}>{t('offline')}</Txt></Card>}

      {/* رُفيدة's card: what she is doing for you now, and the five steps. */}
      <View style={s.pad}>
        <LinearGradient colors={GRAD.brand} start={{ x: rtl ? 1 : 0, y: 0 }} end={{ x: rtl ? 0 : 1, y: 1 }} style={s.hero}>
          <Row gap={12} style={{ alignItems: 'flex-start' }}>
            <Pressable onPress={() => void rufaida.toggle()} accessibilityRole="button" accessibilityLabel={rufaida.name}>
              <LiveAvatar size={52} mode={rufaida.mode} />
            </Pressable>
            <View style={{ flex: 1, gap: 2 }}>
              <Row gap={6}><Waves mode={rufaida.mode} height={12} /><Txt size={12} weight="600" color="rgba(255,255,255,.85)">{t('rbWith', { n: rufaida.name })}</Txt></Row>
              <Txt size={17} weight="700" color="#FFFFFF">{say}</Txt>
            </View>
          </Row>
          <View style={[s.steps, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
            {STEPS.map((k, i) => (
              <View key={k} style={{ flex: 1, gap: 6 }}>
                <View style={[s.stepBar, i < done && { backgroundColor: '#FFFFFF' }, i === done && { backgroundColor: 'rgba(255,255,255,.55)' }]} />
                <Txt size={11} weight={i === done ? '700' : '500'} color={i <= done ? '#FFFFFF' : 'rgba(255,255,255,.7)'} center lines={1}>{t(k)}</Txt>
              </View>
            ))}
          </View>
          <Row gap={8} style={{ marginTop: 4, flexDirection: rtl ? 'row-reverse' : 'row' }}>
            <Pressable onPress={go(slot ? '/plan' : campaign?.campaign_id ? `/offers?campaign=${campaign.campaign_id}` : '/offers')}
              style={({ pressed }) => [s.heroMain, pressed && { opacity: 0.7 }]} accessibilityRole="button">
              <Txt size={16} weight="600" color={C.teal} center>{slot ? t('viewPlan') : t('svcArrange')}</Txt></Pressable>
            <Pressable onPress={() => void rufaida.toggle()} style={({ pressed }) => [s.heroAlt, pressed && { opacity: 0.7 }]} accessibilityRole="button">
              <Txt size={16} weight="600" color="#FFFFFF" center>{rufaida.mine ? t('hfOn', { n: rufaida.name }) : t('rhAsk', { n: rufaida.name })}</Txt></Pressable>
          </Row>
        </LinearGradient>
        <HScroll gap={8} pad={0}>
          {asks.map((x) => (
            <Pressable key={x} onPress={() => rufaida.ask(x)} accessibilityRole="button" style={({ pressed }) => [s.chip, pressed && { opacity: 0.7 }]}>
              <Icon d={ICON.spark} size={13} color={C.teal} /><Txt size={13} weight="600" color={C.ink}>{x}</Txt>
            </Pressable>
          ))}
        </HScroll>
      </View>

      {/* A campaign near you, from the agents. */}
      {campaign && !slot && (
        <View style={s.pad}>
          <Card onPress={go(campaign.campaign_id ? `/offers?campaign=${campaign.campaign_id}` : '/offers')} style={s.notice}>
            <Row gap={12}>
              <Circle size={40} bg={C.mintSoft}><Icon d={ICON.shield} size={18} color={C.teal} /></Circle>
              <View style={{ flex: 1 }}>
                <Txt size={12} weight="600" color={C.teal}>{t('homeMsg')}</Txt>
                <Txt size={16} weight="700">{t('homeCampaign')}</Txt>
              </View>
              <Icon d={rtl ? ICON.chevronLeft : ICON.chevronRight} size={18} color={C.muted} />
            </Row>
          </Card>
        </View>
      )}

      {/* Next appointment, Sehhaty style. */}
      {head(t('homeNext'), go('/appointments'))}
      <View style={s.pad}>
        <Card style={s.appt}>
          {slot ? (
            <Row gap={12} style={{ alignItems: 'flex-start' }}>
              <View style={s.date}>
                <Txt size={12} weight="600" color={C.teal}>{when(slot.iso, locale, { month: 'short' })}</Txt>
                <Txt size={22} weight="700" color={C.teal}>{when(slot.iso, locale, { day: 'numeric' })}</Txt>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt size={13} weight="600" color={plan!.confirmed ? C.teal : C.amberInk}>{plan!.confirmed ? '✓ ' + t('confirmed') : t('pending')}{slot.cost?.free ? '  ·  ' + t('homeFree') : ''}</Txt>
                <Txt size={16} weight="700">{when(slot.iso, locale, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}</Txt>
                <Txt size={14} color={C.inkSoft} lines={1}>{placeName(slot, t, lang)}</Txt>
                <Row gap={8} style={{ marginTop: 8 }}>
                  <Pressable onPress={go('/plan')} style={({ pressed }) => [s.btn, pressed && { opacity: 0.7 }]} accessibilityRole="button"><Txt size={15} weight="600" color="#FFFFFF" center>{t('viewPlan')}</Txt></Pressable>
                  {slot.kind !== 'home_visit' && <Pressable onPress={go('/map')} style={({ pressed }) => [s.btn, s.btnSoft, pressed && { opacity: 0.7 }]} accessibilityRole="button"><Txt size={15} weight="600" color={C.teal} center>{t('tripTitle')}</Txt></Pressable>}
                </Row>
              </View>
            </Row>
          ) : (
            <Row gap={12}>
              <Circle size={44} bg={C.mintSoft}><Icon d={ICON.calendar} size={20} color={C.teal} /></Circle>
              <View style={{ flex: 1 }}><Txt size={16} weight="700">{t('noBooking')}</Txt>
                <Pressable onPress={go('/booking')} hitSlop={6} accessibilityRole="button"><Txt size={14} weight="600" color={C.teal}>{t('pickTime')}</Txt></Pressable></View>
            </Row>
          )}
        </Card>
      </View>

      {/* Services */}
      {head(t('svcTitle'))}
      <View style={[s.grid, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
        {SERVICES.map((x) => (
          <Pressable key={x.key} onPress={go(x.to)} accessibilityRole="button" accessibilityLabel={t(x.key)} style={({ pressed }) => [s.svc, pressed && { opacity: 0.7 }]}>
            <View style={s.svcIcon}><Icon d={x.icon} size={22} color={C.tileInk} /></View>
            <Txt size={12} weight="500" center lines={2}>{t(x.key)}</Txt>
          </Pressable>
        ))}
      </View>

      {/* In the district */}
      {!!events.length && <>
        {head(t('homeNews'))}
        <HScroll>
          {events.map((e) => (
            <Card key={e.id} style={s.event} onPress={e.bookable ? go('/booking') : undefined}>
              <Txt size={12} weight="600" color={C.mint}>{when(e.start, locale, { weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Txt>
              <Txt size={15} weight="700" lines={2}>{pick(e as never, 'title')}</Txt>
              <Txt size={12} color={C.muted} lines={1}>{pick(e as never, 'place')}</Txt>
            </Card>
          ))}
        </HScroll>
      </>}

      {/* A short tip */}
      {!!tips.length && <>
        {head(t('homeAware'))}
        <HScroll>
          {tips.map((x) => {
            const [bg, ink] = tile(x.c, x.ink);
            return (
              <Pressable key={x.key} onPress={() => setTip(x)} accessibilityRole="button" style={({ pressed }) => [s.tip, { backgroundColor: bg }, pressed && { opacity: 0.8 }]}>
                <View style={s.tipIcon}><Icon d={x.icon} size={18} color={ink} /></View>
                <Txt size={11} weight="700" color={ink} lines={1}>{L(x.tag, lang)}</Txt>
                <Txt size={15} weight="700" lines={3}>{L(x.title, lang)}</Txt>
              </Pressable>
            );
          })}
        </HScroll>
      </>}
      <View style={{ marginTop: 26 }}><Skyline width="100%" height={110} opacity={scheme === 'dark' ? 0.25 : 0.9} /></View>
      <TipSheet tip={tip} onClose={() => setTip(null)} />
    </ScrollView>
  );
}

const s = themed(() => StyleSheet.create({
  top: { paddingHorizontal: 18, paddingBottom: 12, backgroundColor: C.head, borderBottomWidth: 1, borderBottomColor: C.line },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 8, right: 8, width: 9, height: 9, borderRadius: 5, backgroundColor: '#E2D36B', borderWidth: 1.5, borderColor: C.head },
  pad: { paddingHorizontal: 16, gap: 10 },
  hero: { marginTop: 14, borderRadius: R.card, padding: 16, gap: 14 },
  steps: { gap: 6 },
  stepBar: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,.25)' },
  heroMain: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: '#FFFFFF', justifyContent: 'center', paddingHorizontal: 10 },
  heroAlt: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: 'rgba(255,255,255,.18)', justifyContent: 'center', paddingHorizontal: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.card, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: C.edge },
  notice: { marginTop: 12, borderWidth: 1.5, borderColor: C.teal, paddingVertical: 12 },
  secHead: { paddingHorizontal: 18, marginTop: 22, marginBottom: 10 },
  appt: { paddingVertical: 14 },
  date: { width: 58, paddingVertical: 8, borderRadius: 14, backgroundColor: C.mintSoft, alignItems: 'center' },
  btn: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: C.teal, justifyContent: 'center', paddingHorizontal: 8 },
  btnSoft: { backgroundColor: C.mintSoft },
  grid: { flexWrap: 'wrap', paddingHorizontal: 10, rowGap: 14 },
  svc: { width: '25%', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  svcIcon: { width: 58, height: 58, borderRadius: 18, backgroundColor: C.card, borderWidth: 1, borderColor: C.edge, alignItems: 'center', justifyContent: 'center' },
  event: { width: 200, height: 110, gap: 4, paddingVertical: 12 },
  tip: { width: 168, height: 168, gap: 6, padding: 14, borderRadius: R.tile },
  tipIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: scheme === 'dark' ? 'rgba(0,0,0,.25)' : 'rgba(255,255,255,.75)', marginBottom: 4 },
}));
