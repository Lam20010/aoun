// «رتّبي موعدك»: the 2.0 behavioral and resource agents, step by step.
// The person says what makes the visit hard and what would help; the server offers up to three real places
// (never the one they just missed), and nothing is booked until they choose one. Preferences are kept only if
// they switch on «احفظي تفضيلاتي».
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, ApiError, refresh, type Barrier, type CareOffer, type CarePrefs, type InboxMessage, type Journey } from '../src/api';
import { useT, when } from '../src/i18n';
import { C, R } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Button, Card, Circle, Pill, Row, Txt } from '../src/ui/kit';

const BARRIERS: { key: Barrier; ar: string; en: string; icon: string }[] = [
  { key: 'work_hours', ar: 'وقت الدوام', en: 'Work hours', icon: ICON.clock },
  { key: 'transport', ar: 'ما عندي مشوار', en: 'No ride', icon: ICON.car },
  { key: 'far', ar: 'المركز بعيد', en: 'Too far', icon: ICON.pin },
  { key: 'fear', ar: 'متوترة من الفحص', en: 'Worried about it', icon: ICON.heart },
  { key: 'no_need', ar: 'ما أحس إني محتاجة', en: 'I don\'t feel I need it', icon: ICON.bulb },
  { key: 'other', ar: 'شي ثاني', en: 'Something else', icon: ICON.chat },
  { key: 'none', ar: 'ما فيه شي، بس أبي موعد', en: 'Nothing, just a time', icon: ICON.calendar },
];

export default function Offers() {
  const { lang, locale, rtl } = useT();
  const T = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const params = useLocalSearchParams<{ campaign?: string }>();
  const [journey, setJourney] = useState<Journey>();
  const [invite, setInvite] = useState<InboxMessage>();
  const [prefs, setPrefs] = useState<CarePrefs>({ barrier: 'none', evening: false, ride: false, step_free: false, remember: false });
  const [offers, setOffers] = useState<CareOffer[]>();
  const [support, setSupport] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [callbackSent, setCallbackSent] = useState(false);
  const [offline, setOffline] = useState(false);

  useFocusEffect(useCallback(() => {
    let live = true;
    Promise.all([api.journey(), api.savedPrefs(), api.inbox()]).then(([j, saved, box]) => {
      if (!live) return;
      setJourney(j);
      if (saved.saved) setPrefs({ barrier: saved.barrier, evening: saved.evening, ride: saved.ride, step_free: saved.step_free, remember: true });
      const open = box.messages.filter((m) => m.kind === 'campaign_invitation' && m.campaign?.active);
      setInvite(open.find((m) => m.campaign_id === params.campaign) ?? open[0]);
    }).catch(() => { if (live) setOffline(true); });
    return () => { live = false; };
  }, [params.campaign]));

  const pick = (b: Barrier) => {
    setOffers(undefined); setSupport('');
    // What usually helps, pre-set; the person can still change it.
    setPrefs((p) => ({ ...p, barrier: b, evening: b === 'work_hours' ? true : p.evening, ride: b === 'transport' ? true : p.ride }));
  };
  const toggle = (k: 'evening' | 'ride' | 'step_free' | 'remember') => (v: boolean) => { setOffers(undefined); setPrefs((p) => ({ ...p, [k]: v })); };

  const search = async () => {
    if (busy) return;
    setBusy(true); setNotice('');
    try {
      const r = await api.careOffers(prefs);
      setOffers(r.options); setSupport(r.next_action);
    } catch (e) {
      setOffers(undefined);
      setNotice(e instanceof ApiError && e.detail === 'screening_not_open'
        ? T('ما عندك إحالة فحص مفتوحة الآن.', 'You have no open screening referral right now.')
        : T('تعذّر البحث الآن. حاولي مرة ثانية.', 'Could not search right now. Try again.'));
    } finally { setBusy(false); }
  };
  const confirm = async (o: CareOffer) => {
    if (busy) return;
    setBusy(true); setNotice('');
    try {
      await api.confirmOffer(o.offer_id);
      await refresh();
      router.replace('/plan');
    } catch (e) {
      const stale = e instanceof ApiError && (e.detail === 'request_new_offer' || e.detail === 'slot_taken');
      setNotice(stale ? T('هالموعد ما عاد متاح. جبت لك مواعيد جديدة.', 'That time is no longer available. Here are fresh options.')
        : T('تعذّر التأكيد. حاولي مرة ثانية.', 'Could not confirm. Try again.'));
      if (stale) { setBusy(false); return search(); }
    } finally { setBusy(false); }
  };
  const askNurse = async () => {
    if (!journey?.case_id || busy) return;
    setBusy(true);
    try { await api.referralDecision(journey.case_id, 'callback'); setCallbackSent(true); }
    catch { setNotice(T('تعذّر إرسال الطلب.', 'Could not send the request.')); }
    finally { setBusy(false); }
  };

  const stage = journey?.stage;
  const missed = stage === 'missed' && journey?.last;
  const closed = stage === 'completed' || stage === 'closed' || stage === 'no_referral' || stage === 'not_due';
  return (
    <Screen title={T('رتّبي موعد فحصك', 'Arrange your screening')}>
      {missed && <Card style={[st.banner, { borderColor: '#5A3A14' }]}>
        <Row gap={10}><Circle size={36} bg={C.yellow}><Icon d={ICON.calendar} size={18} color={C.yellowInk} /></Circle>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt weight="800">{T('فاتك موعدك، ولا يهمك', 'You missed your visit. That\'s okay')}</Txt>
            <Txt size={13} color={C.inkSoft}>{T(`كان ${when(journey!.last!.start, locale)} في ${journey!.last!.center}. اختاري وقتًا ثانيًا، وما راح نعرض نفس الموعد.`,
              `It was ${when(journey!.last!.start, locale)} at ${journey!.last!.center}. Pick another time; we won't offer the same one.`)}</Txt>
          </View></Row>
      </Card>}
      {invite?.campaign && !missed && <Card style={[st.banner, { borderColor: C.teal }]}>
        <Row gap={10}><Circle size={36} bg={C.mintSoft}><Icon d={ICON.shield} size={18} color={C.mint} /></Circle>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt size={12} weight="700" color={C.mint}>{T('من وزارة الصحة لحيّك', 'From the Ministry for your district')}</Txt>
            <Txt weight="800">{T(invite.campaign.title_ar, invite.campaign.title_en)}</Txt>
            <Txt size={13} color={C.inkSoft}>{T(`مواعيد مجانية لمدة ${invite.campaign.days} أيام، ${invite.campaign.window}.`, `Free places for ${invite.campaign.days} days, ${invite.campaign.window}.`)}</Txt>
          </View></Row>
      </Card>}
      {stage === 'booked' && journey?.current && <Card style={{ gap: 8 }}>
        <Txt weight="800">{T('عندك موعد محجوز', 'You already have a visit booked')}</Txt>
        <Txt size={14} color={C.inkSoft}>{when(journey.current.start, locale)} · {journey.current.center}</Txt>
        <Button title={T('عرض خطتي', 'View my plan')} onPress={() => router.push('/plan')} />
      </Card>}
      {closed && stage !== undefined && <Card><Txt>{stage === 'completed'
        ? T('فحصك مكتمل وأكدته العيادة. شكرًا لك!', 'Your screening is complete and verified by the clinic. Thank you!')
        : T('ما عندك فحص مستحق الآن.', 'You have no screening due right now.')}</Txt></Card>}

      {!closed && stage !== 'booked' && <>
        <Txt size={17} weight="800">{T('١. وش أكثر شي يصعّب عليك الفحص؟', '1. What makes the visit hardest?')}</Txt>
        <View style={[st.chips, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
          {BARRIERS.map((b) => { const on = prefs.barrier === b.key;
            return <Pressable key={b.key} onPress={() => pick(b.key)} accessibilityRole="radio" accessibilityState={{ selected: on }}
              style={[st.chip, on && { backgroundColor: C.teal, borderColor: C.teal }]}>
              <Icon d={b.icon} size={16} color={on ? C.white : C.mint} /><Txt size={14} weight="700" color={on ? C.white : C.ink}>{T(b.ar, b.en)}</Txt>
            </Pressable>; })}
        </View>

        <Txt size={17} weight="800">{T('٢. وش يسهّل عليك؟', '2. What would help?')}</Txt>
        <Card style={{ gap: 12 }}>
          <Row><Txt style={{ flex: 1 }}>{T('بعد الدوام (من ٤ العصر)', 'After work (from 4 pm)')}</Txt><Switch value={prefs.evening} onValueChange={toggle('evening')} accessibilityLabel={T('بعد الدوام', 'After work')} /></Row>
          <Row><Txt style={{ flex: 1 }}>{T('أحتاج توصيل للموعد', 'I need a ride')}</Txt><Switch value={prefs.ride} onValueChange={toggle('ride')} accessibilityLabel={T('توصيل', 'Ride')} /></Row>
          <Row><Txt style={{ flex: 1 }}>{T('مدخل بدون درج', 'Step-free entrance')}</Txt><Switch value={prefs.step_free} onValueChange={toggle('step_free')} accessibilityLabel={T('بدون درج', 'Step-free')} /></Row>
          <View style={{ height: 1, backgroundColor: C.line }} />
          <Row><View style={{ flex: 1 }}><Txt>{T('احفظي تفضيلاتي للمرات الجاية', 'Remember my preferences next time')}</Txt>
            <Txt size={12} color={C.muted}>{T('تقدرين تمسحينها من الإعدادات بأي وقت.', 'You can erase them in Settings any time.')}</Txt></View>
            <Switch value={prefs.remember} onValueChange={toggle('remember')} accessibilityLabel={T('حفظ التفضيلات', 'Remember preferences')} /></Row>
        </Card>
        <Button title={busy && !offers ? '…' : T('اعرضي المواعيد المناسبة', 'Show matching times')} onPress={() => { void search(); }} disabled={busy}
          icon={<Icon d={ICON.calendar} size={16} color={C.white} />} />
      </>}

      {busy && <ActivityIndicator color={C.mint} />}
      {offline && <Txt color={C.inkSoft}>{T('تعذّر الاتصال الآن. حاولي بعد شوي.', 'Could not connect. Try again shortly.')}</Txt>}
      {!!notice && <Txt color={C.inkSoft}>{notice}</Txt>}

      {offers && <>
        <Txt size={17} weight="800">{offers.length ? T('٣. اختاري وقتك وأكّديه', '3. Choose and confirm') : T('ما لقينا موعد بهالتفضيلات', 'No time matches these preferences')}</Txt>
        {!offers.length && <Txt size={14} color={C.inkSoft}>{T('جرّبي تطفين أحد الخيارات، أو اطلبي اتصال من فريق الرعاية.', 'Try switching one option off, or ask the care team to call you.')}</Txt>}
        {offers.map((o, i) => (
          <Card key={o.offer_id} style={{ gap: 6, borderColor: i === 0 ? C.teal : C.edge }}>
            {i === 0 && <Pill text={T('الأنسب لك', 'Best match')} />}
            <Txt size={18} weight="800">{when(o.start, locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Txt>
            <Txt size={16} weight="700" color={C.mint}>{when(o.start, locale, { hour: 'numeric', minute: '2-digit' })}</Txt>
            <Row gap={6}><Icon d={ICON.pin} size={15} color={C.inkSoft} /><Txt size={14} style={{ flex: 1 }}>{o.center}</Txt></Row>
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              <Pill tone="gray" text={T(`${o.travel_minutes} دقيقة تقريبًا`, `about ${o.travel_minutes} min`)} />
              {o.ride && <Pill text={T('التوصيل مشمول', 'Ride included')} />}
              {o.step_free && <Pill tone="gray" text={T('بدون درج', 'Step-free')} />}
              <Pill tone="gray" text={T('مجاني · صحتي', 'Free · Sehhaty')} />
            </Row>
            <View style={{ marginTop: 6 }}><Button title={T('أأكّد هالموعد', 'Confirm this time')} onPress={() => { void confirm(o); }} disabled={busy} /></View>
          </Card>
        ))}
        {support === 'offer_nurse_callback' && <Card style={{ gap: 8 }}>
          <Txt weight="800">{T('تبين ممرضة تكلمك قبل الموعد؟', 'Would you like a nurse to call before the visit?')}</Txt>
          <Txt size={14} color={C.inkSoft}>{T('تشرح لك الفحص وتجاوب على أسئلتك، بدون أي التزام.', 'She explains the check and answers your questions. No commitment.')}</Txt>
          {callbackSent ? <Pill text={T('وصل طلبك لفريق الرعاية', 'Your request is with the care team')} />
            : <Button tone="ghost" title={T('اطلبي اتصال ممرضة', 'Ask for a nurse call')} onPress={() => { void askNurse(); }} />}
        </Card>}
        {support === 'offer_screening_information' && <Card style={{ gap: 6 }}>
          <Txt weight="800">{T('ليش الفحص وأنا ما أحس بشي؟', 'Why check if I feel fine?')}</Txt>
          <Txt size={14} color={C.inkSoft}>{T('الفحص المبكر يكشف المشكلة قبل ما تظهر أعراضها، ووقتها علاجها أسهل. وهو مجاني في المركز الصحي.',
            'Early screening finds a problem before symptoms appear, when it is easier to treat. It is free at the health center.')}</Txt>
        </Card>}
        {!offers.length && !callbackSent && <Button tone="ghost" title={T('اطلبي اتصال من فريق الرعاية', 'Ask the care team to call')} onPress={() => { void askNurse(); }} />}
        {!offers.length && callbackSent && <Pill text={T('وصل طلبك لفريق الرعاية', 'Your request is with the care team')} />}
      </>}

      <Pressable onPress={() => router.push('/screening-chat')} accessibilityRole="button" style={[st.link, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
        <Icon d={ICON.chat} size={16} color={C.mint} /><Txt size={14} weight="700" color={C.mint}>{T('تفضلين تكتبين لرفيدة بكلامك؟', 'Prefer to tell Rufaydah in your own words?')}</Txt>
      </Pressable>
    </Screen>
  );
}

const st = StyleSheet.create({
  banner: { gap: 6, borderWidth: 1.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.pill, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.card },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', paddingVertical: 8 },
});
