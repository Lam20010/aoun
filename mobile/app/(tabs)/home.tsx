// Home: a portal-style top (logo bar + a banner with three live slides), then
//   1. «توعية»: short awareness cards (the person's own screening first),
//   2. «جديد في حيّك»: health events near home (a mammography truck in the park, free checks after
//      Friday prayer, a group walk) and what the Ministry approved for the district,
//   3. «خطتك»: one line showing how far the plan has come, with the visit card,
//   4. «رعايتي»: care plan, family, the walkway, «حيّ عون», «وقت الإبرة؟», record and messages.
import { useCallback, useMemo, useState } from 'react';
import { Image, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Speech from 'expo-speech';
import { Icon, ICON } from '../../src/ui/Icon';
import { AgentPrompt } from '../../src/ui/AgentPrompt';
import { Avatar } from '../../src/ui/Avatar';
import { TipSheet } from '../../src/ui/TipSheet';
import { HScroll } from '../../src/ui/HScroll';
import { Button, Card, Circle, Row, Txt } from '../../src/ui/kit';
import { useReadable } from '../../src/ui/useReadable';
import { C, GRAD, R } from '../../src/theme';
import { langInfo, useT, when } from '../../src/i18n';
import { useApp } from '../../src/store';
import { api, refresh } from '../../src/api';
import { placeName } from '../../src/data/plan';
import { demoFirstName } from '../../src/data/profile';
import { L, Tip, tipsFor } from '../../src/data/awareness';
import type { DistrictNews, Records } from '../../src/types';
import type { InboxMessage, Journey } from '../../src/api';

type Ev = { id: string; kind: string; start: string; end: string; title_ar: string; title_en: string; place_ar: string; place_en: string;
  lat: number; lon: number; who_ar: string; who_en: string; free: boolean; bookable?: boolean };
const EV_STYLE: Record<string, [string, string, string]> = {
  mammo_truck: ['#37151F', '#DA96AC', 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4'],
  bp_check: ['#372D15', '#FFCB70', 'M3 12h4l2-5 4 10 2-5h6'],
  group_walk: ['#372C15', '#FFCB70', 'M13 4a1.5 1.5 0 1 0 0-.01M9 21l2-6 3 3v3M7 12l3-3 3 2 3 1'],
  vaccine: ['#0F2638', '#1574AD', 'M18 2l4 4M17 7l3-3M19 9L9 19l-4 1 1-4L16 6zM12 10l2 2'],
  talk: ['#162837', '#9ABBD5', 'M7 8h10M7 12h6M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-6l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'],
  mobile_clinic: ['#0F2638', '#1574AD', 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4'],
  evening_hours: ['#151537', '#9B9BD4', 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'],
};

export default function Home() {
  const { t, rtl, lang, locale, pick } = useT();
  const T = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const insets = useSafeAreaInsets();
  const plan = useApp((s) => s.plan);
  const me = useApp((s) => s.me);
  const voice = useApp((s) => s.voice);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [news, setNews] = useState<DistrictNews & { events?: Ev[] } | null>(null);
  const [rec, setRec] = useState<Records | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [ev, setEv] = useState<Ev | null>(null);
  const [journey, setJourney] = useState<Journey | null>(null);
  const [latest, setLatest] = useState<InboxMessage | null>(null);
  const load = useCallback(() => {
    setBusy(true);
    api.journey().then(setJourney).catch(() => {});
    api.inbox().then((b) => setLatest(b.messages[0] ?? null)).catch(() => {});
    refresh().then(() => setOffline(false)).catch(() => setOffline(true)).finally(() => setBusy(false));
    api.district().then((d) => setNews(d as never)).catch(() => {});
    api.records().then(setRec).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const slot = plan?.slot ?? null;
  const seh = me?.sehhaty;
  const name = (lang === 'ar' ? seh?.first_name_ar : seh?.first_name_en) || demoFirstName(me?.gender ?? voice, lang);
  const tips = useMemo(() => tipsFor(plan?.screening), [plan?.screening]);
  const events = (news?.events ?? []).slice(0, 6);
  const challenge = news?.interventions.find((x) => x.kind === 'challenge');

  // the plan, one line
  const visited = plan?.case_status === 'completed';
  const results = (rec?.records ?? []).filter((r) => plan?.result_ids?.includes(r.id));
  const firstResultDay = results.map((r) => r.taken_at.slice(0, 10)).sort()[0];
  const followedUp = !!firstResultDay && !!rec?.notes.some((n) => n.created_at.slice(0, 10) >= firstResultDay
    && results.some((r) => r.doctor?.id === n.doctor.id));
  const raw = [
    { label: T('الحجز', 'Booked'), done: !!slot || visited },
    { label: T('التأكيد', 'Confirmed'), done: !!plan?.confirmed || visited },
    { label: T('يوم الفحص', 'Visit'), done: visited },
    { label: T('النتيجة', 'Result'), done: results.length > 0 },
    { label: T('المتابعة', 'Follow-up'), done: followedUp },
  ];
  // A step counts only when the ones before it are done (a result from an older visit does not skip ahead).
  const steps = raw.map((x, i) => ({ ...x, done: raw.slice(0, i + 1).every((y) => y.done) }));
  const doneN = steps.filter((x) => x.done).length;
  const next = steps.find((x) => !x.done);
  // عون 2.0: the follow-up agent's latest word for this person, and whether it needs them to act.
  const stage = journey?.stage;
  const actionable = stage === 'invited' || stage === 'missed';
  const nextText = stage === 'missed' && !slot ? T('فاتك الموعد: اختاري وقتًا ثانيًا', 'You missed the visit: pick another time')
    : !slot && !visited ? T('الخطوة الجاية: نحجز موعد فحصك', 'Next: book your check-up')
    : !plan?.confirmed && !visited ? T('الخطوة الجاية: أكّدي الموعد', 'Next: confirm the visit')
    : slot && !visited ? T(`الخطوة الجاية: فحصك ${when(slot.iso, locale, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}`, `Next: your visit, ${when(slot.iso, locale, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}`)
    : !results.length ? T('الخطوة الجاية: الطبيب يراجع نتيجتك', 'Next: the doctor reviews your result')
    : T('نتيجتك وصلت، شوفي ملاحظات الطبيب', 'Your result is in; see the doctor\'s notes');

  useReadable([
    t('hello') + ' ' + name, nextText,
    ...tips.slice(0, 2).map((x) => L(x.title, lang)),
    ...events.slice(0, 3).map((e) => pick(e as never, 'title') + '، ' + pick(e as never, 'place')),
  ]);

  const say = (text: string) => { try { Speech.stop(); Speech.speak(text, { language: langInfo(lang).speech, rate: 0.95 }); } catch {} };
  // Quick actions (like Sehhaty's chips, but only what this app is for).
  const quick = [
    { key: 'book', label: T('احجزي موعد', 'Book'), icon: ICON.calendar, to: '/booking' },
    { key: 'plan', label: T('خطتي', 'My plan'), icon: ICON.doc, to: slot ? '/plan' : '/care' },
    { key: 'results', label: T('نتائجي', 'Results'), icon: ICON.chart, to: '/notebook?seg=results' },
    { key: 'meds', label: T('أدويتي', 'Medicines'), icon: ICON.pill, to: '/meds' },
    { key: 'walk', label: T('المشي', 'Walk'), icon: ICON.walk, to: '/walk' },
  ];
  // What the agent can do right now, from where the person is in the plan.
  const asks = !slot && !visited
    ? [T('احجزي لي أقرب موعد', 'Book me the nearest time'), T('ليش أسوي الفحص؟', 'Why this check?'), T('أبي طبيبة', 'I want a female doctor'), T('ما عندي مشوار', 'I have no ride')]
    : results.length
    ? [T('اقرئي نتيجتي', 'Read my result'), T('وش قال الطبيب؟', 'What did the doctor say?'), T('اقرئي أدويتي', 'Read my medicines')]
    : [T('متى موعدي؟', 'When is my visit?'), T('ودّيني للعيادة', 'Take me to the clinic'), T('غيّري الموعد', 'Change the time'), T('وش أجهز قبل الفحص؟', 'How do I prepare?')];
  const doctor = slot?.doctor;

  const head = (title: string, sub?: string) => (
    <View style={{ paddingHorizontal: 20, marginTop: 24, marginBottom: 10 }}>
      <Txt size={21} weight="800">{title}</Txt>
      {!!sub && <Txt size={13} color={C.muted}>{sub}</Txt>}
    </View>
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 210 }}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      {/* ===== top, in the spirit of Sehhaty: navy header, greeting, quick actions and the agent ===== */}
      <LinearGradient colors={['#002336', '#0B3A55']} style={[s.top, { paddingTop: insets.top + 8 }]}>
        <Image source={require('../../assets/aoun-mark-white.png')} style={s.topMark} resizeMode="contain" />
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={6}>
            <Pressable onPress={() => router.push('/assistant')} accessibilityRole="button" accessibilityLabel={t('assistantMenu')} hitSlop={6} style={s.topBtn}><Icon d={'M4 7h16M4 12h12M4 17h16'} size={22} color={C.white} /></Pressable>
            <Pressable onPress={() => router.push('/inbox')} accessibilityRole="button" accessibilityLabel={T('رسائل عون', 'Aoun inbox')} hitSlop={6} style={s.topBtn}><Icon d={ICON.bell} size={21} color={C.white} />{actionable && <View style={s.badge} />}</Pressable>
          </Row>
          {/* logo next to the name, like the cluster logo in Sehhaty */}
          <Row gap={8}>
            <Image source={require('../../assets/aoun-mark-white.png')} style={{ width: 40, height: 40 }} resizeMode="contain" />
            <View>
              <Txt size={17} weight="800" color={C.white}>{T('عـون للكشف المبكر', 'Aoun early screening')}</Txt>
              <Txt size={11} color="#BFE3F8">{T('Aoun · مكمّل لصحتي', 'عون · Sehhaty companion')}</Txt>
            </View>
          </Row>
          <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" accessibilityLabel={t('settings')} hitSlop={6} style={s.topBtn}><Icon d={ICON.sliders} size={20} color={C.white} /></Pressable>
        </Row>
        <View style={{ marginTop: 22, gap: 2 }}>
          <Txt size={30} weight="800" color={C.white}>{t('hello')} {name}</Txt>
          <Txt size={15} color="#152B37">{me ? T(`عون معك · حي ${me.district_ar}`, `Aoun is with you · ${me.district_en}`) : T('عون معك لفحصك المبكر', 'Aoun is with you for your check-up')}</Txt>
        </View>
        <HScroll gap={8} pad={0} style={{ marginTop: 16, marginHorizontal: -2 }}>
          {quick.map((q) => (
            <Pressable key={q.key} onPress={() => router.push(q.to as never)} accessibilityRole="button" style={s.quick}>
              <Icon d={q.icon} size={18} color="#59C2F9" /><Txt size={15} weight="700" color={C.white}>{q.label}</Txt>
            </Pressable>
          ))}
        </HScroll>
        <View style={{ marginTop: 14 }}><AgentPrompt suggestions={asks} /></View>
      </LinearGradient>

      <View style={s.body}>
      <View style={s.handle}><Icon d={'M6 15l6-6 6 6'} size={18} color={C.teal} /></View>
      {/* upcoming appointment */}
      <View style={{ paddingHorizontal: 20, marginTop: 22, marginBottom: 10 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt size={21} weight="800">{T('موعدك القادم', 'Upcoming appointment')}</Txt>
          <Pressable onPress={() => router.push('/appointments')} accessibilityRole="button" hitSlop={8}><Row gap={2}><Txt size={14} weight="700" color={C.teal}>{T('الكل', 'View all')}</Txt><Icon d={rtl ? ICON.chevronLeft : ICON.chevronRight} size={16} color={C.teal} /></Row></Pressable>
        </Row>
      </View>
      {offline && <Card style={{ marginHorizontal: 20, backgroundColor: C.yellow }}><Txt size={14}>{t('offline')}</Txt></Card>}

      <View style={{ paddingHorizontal: 20 }}>
        <LinearGradient colors={GRAD.apptCard} style={s.appt}>
          {slot ? (
            <>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt size={13} weight="700" color={C.teal}>{plan!.confirmed ? '✓ ' + t('confirmed') : T('موعد مقترح', 'Suggested visit')}</Txt>
                {slot.cost && <View style={[s.tag, { backgroundColor: C.card }]}><Txt size={11} weight="800" color={C.teal}>{slot.cost.free ? T('مجاني · صحتي', 'Free · Sehhaty') : t('youPay', { n: slot.cost.you_pay })}</Txt></View>}
              </Row>
              <Txt size={24} weight="800">{when(slot.iso, locale, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}</Txt>
              <Txt size={14} color={C.inkSoft}>{when(slot.iso, locale, { day: 'numeric', month: 'long' })} · {lang === 'ar' ? plan!.screening_ar : plan!.screening_en}</Txt>
              <View style={s.dash} />
              <Row gap={8}><Icon d={ICON.pin} size={16} color={C.inkSoft} /><Txt size={14} style={{ flex: 1 }} lines={1}>{placeName(slot, t, lang)}</Txt></Row>
              {slot.doctor && <Row gap={8}><Icon d={ICON.people} size={16} color={C.inkSoft} /><Txt size={14} style={{ flex: 1 }} lines={1}>{pick(slot.doctor as never, 'name')}</Txt></Row>}
              <Row gap={8} style={{ marginTop: 10 }}>
                <View style={{ flex: 1 }}><Button title={t('viewPlan')} onPress={() => router.push('/plan')} /></View>
                {slot.kind !== 'home_visit' && <View style={{ flex: 1 }}><Button title={plan?.ride ? T('التوصيل', 'Your ride') : T('كيف أوصل', 'Getting there')} tone="ghost" onPress={() => router.push('/map')} icon={<Icon d={ICON.car} size={16} />} /></View>}
              </Row>
            </>
          ) : (
            <View style={{ gap: 10 }}>
              <Txt size={20} weight="800">{t('noBooking')}</Txt>
              <Txt size={14} color={C.inkSoft}>{plan ? (lang === 'ar' ? plan.screening_ar : plan.screening_en) : ''}</Txt>
              <Button title={T('رتّبي موعدك حسب ظروفك', 'Arrange around what suits you')} onPress={() => router.push('/offers')} icon={<Icon d={ICON.sliders} color={C.white} size={16} />} />
              <Button title={t('pickTime')} tone="ghost" onPress={() => router.push('/booking')} icon={<Icon d={ICON.calendar} size={16} />} />
              {me?.calls_ok !== false && <Button title={t('bookAppt')} tone="ghost" onPress={() => router.push('/incoming')} icon={<Icon d={ICON.phone} size={16} />} />}
            </View>
          )}
        </LinearGradient>
      </View>

      {actionable && latest && (
        <View style={{ paddingHorizontal: 20, marginTop: 12 }}>
          <Card style={{ gap: 8, borderColor: stage === 'missed' ? '#5A3A14' : C.teal, borderWidth: 1.5 }} onPress={() => router.push('/inbox')}>
            <Row gap={10}>
              <Circle size={38} bg={stage === 'missed' ? C.yellow : C.mintSoft}><Icon d={stage === 'missed' ? ICON.clock : latest.campaign ? ICON.shield : ICON.bell} size={18} color={stage === 'missed' ? C.yellowInk : C.mint} /></Circle>
              <View style={{ flex: 1 }}>
                <Txt size={12} weight="700" color={stage === 'missed' ? C.yellowInk : C.mint}>{T('رسالة من عون', 'A message from Aoun')}</Txt>
                <Txt size={16} weight="800">{stage === 'missed' ? T('فاتك موعدك، ولا يهمك', 'You missed your visit. That\'s okay')
                  : latest.campaign ? T(latest.campaign.title_ar, latest.campaign.title_en) : T('فحصك المبكر مستحق', 'Your early screening is due')}</Txt>
              </View>
            </Row>
            <Txt size={14} color={C.inkSoft}>{stage === 'missed' ? T('اختاري وقتًا ثانيًا، وما راح نعرض نفس الموعد.', 'Pick another time; we won\'t offer the same one.')
              : latest.campaign ? T(`مواعيد مجانية إضافية في حيّك لمدة ${latest.campaign.days} أيام (${latest.campaign.window}).`, `Extra free places in your district for ${latest.campaign.days} days (${latest.campaign.window}).`)
              : T('قولي لنا وش يصعّب عليك الفحص، ونقترح وقتًا يناسبك.', 'Tell us what makes it hard, and we suggest a time that suits you.')}</Txt>
            <Button title={stage === 'missed' ? T('اختاري وقتًا ثانيًا', 'Pick another time') : T('رتّبي موعدك', 'Arrange your visit')}
              onPress={() => router.push(latest.campaign_id ? { pathname: '/offers', params: { campaign: latest.campaign_id } } : '/offers')} />
          </Card>
        </View>
      )}

      {head(T('خطتك', 'Your plan'), T(`${doneN} من ${steps.length} خطوات`, `${doneN} of ${steps.length} steps`))}
      <View style={{ paddingHorizontal: 20 }}>
        <Card style={{ gap: 12 }} onPress={() => router.push('/care')}>
          <View style={{ height: 34, justifyContent: 'center' }}>
            <View style={s.line}><View style={[s.lineFill, { width: `${Math.max(0, doneN - 1) / (steps.length - 1) * 100}%`, alignSelf: rtl ? 'flex-end' : 'flex-start' }]} /></View>
            <Row style={{ justifyContent: 'space-between', position: 'absolute', left: 0, right: 0 }}>
              {steps.map((x, i) => (
                <View key={i} style={[s.node, x.done ? { backgroundColor: C.teal, borderColor: C.teal } : next === x ? { borderColor: C.teal } : null]}>
                  {x.done ? <Icon d={ICON.check} size={13} color={C.white} width={3} /> : <Txt size={11} weight="800" color={next === x ? C.teal : C.muted}>{i + 1}</Txt>}
                </View>
              ))}
            </Row>
          </View>
          <Row style={{ justifyContent: 'space-between' }}>
            {steps.map((x, i) => <Txt key={i} size={11} weight={next === x ? '800' : '600'} color={x.done || next === x ? C.ink : C.muted} center style={{ width: 60 }}>{x.label}</Txt>)}
          </Row>
          <Row gap={8} style={{ backgroundColor: C.mintSoft, borderRadius: 14, padding: 10 }}>
            <Icon d={ICON.spark ?? ICON.check} size={16} color={C.teal} /><Txt size={13} weight="700" style={{ flex: 1 }}>{nextText}</Txt>
          </Row>
        </Card>
      </View>


      {/* care team: your doctor and your voice assistant */}
      {head(T('فريق رعايتك', 'Your care team'))}
      <View style={{ paddingHorizontal: 20 }}>
        <Row gap={12} style={{ alignItems: 'stretch' }}>
          <Card style={s.team}>
            <Circle size={52} bg={C.mintSoft}><Icon d={ICON.people} size={22} color={C.teal} /></Circle>
            <Txt size={15} weight="800" center lines={1}>{doctor ? pick(doctor as never, 'name') : T('طبيبك', 'Your doctor')}</Txt>
            <Txt size={12} color={C.teal} center lines={1}>{doctor ? pick(doctor as never, 'specialty') : T('يتحدد مع الحجز', 'Set when you book')}</Txt>
            <View style={{ gap: 6, alignSelf: 'stretch', marginTop: 4 }}>
              <Pressable onPress={() => router.push('/booking')} accessibilityRole="button" style={[s.teamBtn, { backgroundColor: C.teal }]}><Txt size={13} weight="700" color={C.white}>{T('موعد', 'Appointment')}</Txt></Pressable>
              <Pressable onPress={() => router.push('/messages')} accessibilityRole="button" style={s.teamBtn}><Txt size={13} weight="700" color={C.teal}>{T('رسالة', 'Message')}</Txt></Pressable>
            </View>
          </Card>
          <Card style={s.team}>
            <View style={s.teamAva}><Avatar size={52} /></View>
            <Txt size={15} weight="800" center lines={1}>{t(voice === 'f' ? 'female' : 'male')}</Txt>
            <Txt size={12} color={C.teal} center lines={1}>{T('مساعدتك الصوتية', 'Your voice assistant')}</Txt>
            <View style={{ gap: 6, alignSelf: 'stretch', marginTop: 4 }}>
              <Pressable onPress={() => router.push('/assistant')} accessibilityRole="button" style={[s.teamBtn, { backgroundColor: C.teal }]}><Txt size={13} weight="700" color={C.white}>{T('كلّميها', 'Talk')}</Txt></Pressable>
              {me?.calls_ok !== false
                ? <Pressable onPress={() => router.push('/incoming')} accessibilityRole="button" style={s.teamBtn}><Txt size={13} weight="700" color={C.teal}>{T('اتصال لترتيب الموعد', 'Call to arrange')}</Txt></Pressable>
                : <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" style={s.teamBtn}><Txt size={13} weight="700" color={C.teal}>{T('المكالمات مطفأة', 'Calls are off')}</Txt></Pressable>}
            </View>
          </Card>
        </Row>
      </View>

      {/* 2. what's new in the district */}
      {head(T('جديد في حيّك', 'New in your district'), me ? T(`فعاليات صحية قريبة منك في ${me.district_ar}`, `Health events near you in ${me.district_en}`) : undefined)}
      {challenge && (
        <Card style={{ marginHorizontal: 20, marginBottom: 10, backgroundColor: '#0F2638', gap: 6 }} onPress={() => router.push('/game')}>
          <Row gap={8}><Icon d={ICON.shield} size={17} color={C.teal} /><Txt size={12} weight="700" color={C.teal}>{T('من وزارة الصحة لحيّك', 'From the Ministry for your district')}</Txt></Row>
          <Row style={{ justifyContent: 'space-between' }}><Txt size={16} weight="800">{pick(challenge as never, 'title')}</Txt><Txt size={14} weight="800" color={C.teal}>{challenge.progress}/{challenge.goal}</Txt></Row>
          <View style={s.track}><View style={[s.fill, { width: `${(challenge.progress ?? 0) / (challenge.goal || 1) * 100}%` }]} /></View>
          <Txt size={12} color={C.inkSoft}>{T('كل موعد ومشي ومساعدة جار في «حيّ عون» تحسب للحي', 'Every booking, walk and neighbour helped counts for the district')}</Txt>
        </Card>
      )}
      <HScroll>
        {events.map((e) => { const st = EV_STYLE[e.kind] ?? EV_STYLE.talk;
          return (
            <Pressable key={e.id} onPress={() => setEv(e)} accessibilityRole="button" style={s.event}>
              <View style={[s.evTop, { backgroundColor: st[0] }]}>
                <View style={s.date}>
                  <Txt size={11} weight="700" color={st[1]} center>{when(e.start, locale, { weekday: 'short' })}</Txt>
                  <Txt size={20} weight="800" color={st[1]} center>{when(e.start, locale, { day: 'numeric' })}</Txt>
                </View>
                <View style={[s.evIcon, { backgroundColor: C.card }]}><Icon d={st[2]} size={22} color={st[1]} /></View>
              </View>
              <View style={{ padding: 12, gap: 3 }}>
                <Txt size={15} weight="800" lines={2}>{pick(e as never, 'title')}</Txt>
                <Row gap={4}><Icon d={ICON.pin} size={13} color={C.muted} /><Txt size={12} color={C.inkSoft} lines={1} style={{ flex: 1 }}>{pick(e as never, 'place')}</Txt></Row>
                <Row gap={4}><Icon d={ICON.clock ?? ICON.calendar} size={13} color={C.muted} /><Txt size={12} color={C.inkSoft}>{when(e.start, locale, { hour: 'numeric', minute: '2-digit' })}</Txt></Row>
                <View style={[s.tag, { backgroundColor: st[0], alignSelf: 'flex-start', marginTop: 4 }]}><Txt size={11} weight="700" color={st[1]}>{e.free ? T('مجاني', 'Free') : ''} · {pick(e as never, 'who')}</Txt></View>
              </View>
            </Pressable>
          ); })}
        {!events.length && <Card style={{ width: 260 }}><Txt size={14} color={C.muted}>{T('ما فيه فعاليات هالأسبوع.', 'No events this week.')}</Txt></Card>}
      </HScroll>

      {/* 1. awareness */}
      {head(T('توعية', 'Health awareness'), T('معلومة قصيرة تفرق في صحتك', 'A short fact that makes a difference'))}
      <HScroll>
        {tips.map((x) => (
          <Pressable key={x.key} onPress={() => setTip(x)} accessibilityRole="button" style={[s.tip, { backgroundColor: x.c }]}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={[s.tipIcon]}><Icon d={x.icon} size={18} color={x.ink} /></View>
              {x.screening === plan?.screening && <View style={[s.tag, { backgroundColor: C.card }]}><Txt size={10} weight="800" color={x.ink}>{T('يخصّك', 'For you')}</Txt></View>}
            </Row>
            <Txt size={11} weight="700" color={x.ink} style={{ marginTop: 10 }}>{L(x.tag, lang)}</Txt>
            <Txt size={16} weight="800" lines={2}>{L(x.title, lang)}</Txt>
            <Txt size={12} color={C.inkSoft} lines={2}>{L(x.facts[0], lang)}</Txt>
          </Pressable>
        ))}
      </HScroll>

      </View>

      <TipSheet tip={tip} onClose={() => setTip(null)} />

      {/* event detail */}
      <Modal visible={!!ev} transparent animationType="slide" onRequestClose={() => setEv(null)}>
        <Pressable style={s.scrim} onPress={() => setEv(null)} />
        {ev && (() => { const st = EV_STYLE[ev.kind] ?? EV_STYLE.talk;
          return (
            <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
              <View style={[s.tipIcon, { width: 52, height: 52, borderRadius: 26, backgroundColor: st[0] }]}><Icon d={st[2]} size={24} color={st[1]} /></View>
              <Txt size={22} weight="800">{pick(ev as never, 'title')}</Txt>
              <Row gap={8}><Icon d={ICON.calendar} size={16} color={C.inkSoft} /><Txt size={15}>{when(ev.start, locale, { weekday: 'long', day: 'numeric', month: 'long' })} · {when(ev.start, locale, { hour: 'numeric', minute: '2-digit' })} – {when(ev.end, locale, { hour: 'numeric', minute: '2-digit' })}</Txt></Row>
              <Row gap={8}><Icon d={ICON.pin} size={16} color={C.inkSoft} /><Txt size={15} style={{ flex: 1 }}>{pick(ev as never, 'place')}</Txt></Row>
              <Row gap={8}><Icon d={ICON.people} size={16} color={C.inkSoft} /><Txt size={15} style={{ flex: 1 }}>{pick(ev as never, 'who')}{ev.free ? T(' · مجاني', ' · free') : ''}</Txt></Row>
              <Row gap={8} style={{ marginTop: 6 }}>
                <View style={{ flex: 1 }}><Button title={T('الاتجاهات', 'Directions')} tone="ghost" icon={<Icon d={ICON.map} size={16} />}
                  onPress={() => Linking.openURL(Platform.OS === 'ios' ? `https://maps.apple.com/?daddr=${ev.lat},${ev.lon}` : `https://www.google.com/maps/dir/?api=1&destination=${ev.lat}%2C${ev.lon}`)} /></View>
                {ev.bookable
                  ? <View style={{ flex: 1 }}><Button title={T('احجزي موعد', 'Book a time')} onPress={() => { setEv(null); router.push('/booking'); }} /></View>
                  : <View style={{ flex: 1 }}><Button title={T('اسمعيها', 'Listen')} onPress={() => say([pick(ev as never, 'title'), pick(ev as never, 'place'), pick(ev as never, 'who')].join('. '))} icon={<Icon d={ICON.mic} size={16} color={C.white} />} /></View>}
              </Row>
            </View>
          ); })()}
      </Modal>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.tealMid },
  bar: { backgroundColor: C.card, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  hero: { padding: 20, paddingTop: 22, gap: 6, overflow: 'hidden', minHeight: 230 },
  top: { paddingHorizontal: 18, paddingBottom: 42, overflow: 'hidden' },
  topMark: { position: 'absolute', width: 340, height: 340, right: -90, top: 40, opacity: 0.06 },
  topBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 8, right: 8, width: 9, height: 9, borderRadius: 5, backgroundColor: '#F2B33D', borderWidth: 1.5, borderColor: '#002336' },
  quick: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,.14)', borderRadius: 24, paddingHorizontal: 16, paddingVertical: 11 },
  handle: { alignSelf: 'center', marginTop: -20, width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderColor: C.teal, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  body: { backgroundColor: C.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30, marginTop: -26, paddingTop: 4 },
  team: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 16, paddingHorizontal: 12 },
  teamAva: { width: 52, height: 52, borderRadius: 26, overflow: 'hidden', backgroundColor: C.mintSoft },
  teamBtn: { borderRadius: 12, paddingVertical: 9, alignItems: 'center', backgroundColor: C.mintSoft },
  heroMark: { position: 'absolute', width: 260, height: 260, left: -40, top: -10, opacity: 0.09 },
  heroBtn: { backgroundColor: C.card, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 10 },
  heroArrow: { width: 40, height: 40, borderRadius: 8, backgroundColor: 'rgba(89,194,249,.28)', alignItems: 'center', justifyContent: 'center' },
  tip: { width: 210, borderRadius: 22, padding: 14, gap: 3 },
  tipIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,.28)', alignItems: 'center', justifyContent: 'center' },
  tag: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  event: { width: 230, borderRadius: 22, backgroundColor: C.card, overflow: 'hidden' },
  evTop: { height: 84, padding: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  date: { backgroundColor: C.card, borderRadius: 14, paddingVertical: 4, paddingHorizontal: 10, minWidth: 50 },
  evIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  track: { height: 8, borderRadius: 4, backgroundColor: C.card, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.tealMid, borderRadius: 4 },
  line: { height: 4, borderRadius: 2, backgroundColor: C.line, marginHorizontal: 14 },
  lineFill: { height: 4, borderRadius: 2, backgroundColor: C.teal },
  node: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: C.line, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  appt: { borderRadius: R.card, padding: 18, gap: 4 },
  dash: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(14,46,69,.25)', marginVertical: 10 },
  grid: { flexWrap: 'wrap', gap: 12, paddingHorizontal: 20 },
  tile: { borderRadius: 24, padding: 14, minHeight: 124, overflow: 'hidden' },
  scrim: { flex: 1, backgroundColor: 'rgba(0,35,54,.35)' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, gap: 10 },
  bullet: { width: 7, height: 7, borderRadius: 4, marginTop: 8 },
});
