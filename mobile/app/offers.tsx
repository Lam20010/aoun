// «رتّبي موعدك»: the 2.0 behavioral and resource agents, step by step.
// The person says what makes the visit hard and what would help; the server offers up to three real places
// (never the one they just missed), and nothing is booked until they choose one. Preferences are kept only if
// they switch on «احفظي تفضيلاتي».
import { useCallback, useState } from 'react';
import { useReadable } from '../src/ui/useReadable';
import { ActivityIndicator, Pressable, StyleSheet, Switch, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, ApiError, refresh, type Barrier, type CareOffer, type CarePrefs, type InboxMessage, type Journey } from '../src/api';
import { useT, when, type Key } from '../src/i18n';
import { C, R, themed } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Button, Card, Circle, Pill, Row, Txt } from '../src/ui/kit';

const BARRIERS: { key: Barrier; label: Key; icon: string }[] = [
  { key: 'work_hours', label: 'bWork', icon: ICON.clock },
  { key: 'transport', label: 'bRide', icon: ICON.car },
  { key: 'far', label: 'bFar', icon: ICON.pin },
  { key: 'fear', label: 'bFear', icon: ICON.heart },
  { key: 'no_need', label: 'bNeed', icon: ICON.bulb },
  { key: 'other', label: 'bOther', icon: ICON.chat },
  { key: 'none', label: 'bNone', icon: ICON.calendar },
];

export default function Offers() {
  const { t, locale, rtl } = useT();
  const { T } = useT();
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
        ? t('oNoReferral')
        : t('errGeneric'));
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
      setNotice(stale ? t('cTaken')
        : t('errGeneric'));
      if (stale) { setBusy(false); return search(); }
    } finally { setBusy(false); }
  };
  const askNurse = async () => {
    if (!journey?.case_id || busy) return;
    setBusy(true);
    try { await api.referralDecision(journey.case_id, 'callback'); setCallbackSent(true); }
    catch { setNotice(t('errGeneric')); }
    finally { setBusy(false); }
  };

  const stage = journey?.stage;
  const missed = stage === 'missed' && journey?.last;
  const closed = stage === 'completed' || stage === 'closed' || stage === 'no_referral' || stage === 'not_due';
  useReadable([t('oTitle'), ...(offers ?? []).map((o) => when(o.start, locale) + '، ' + o.center)]);
  return (
    <Screen title={t('oTitle')}>
      {missed && <Card style={[st.banner, { borderColor: '#5A3A14' }]}>
        <Row gap={10}><Circle size={36} bg={C.yellow}><Icon d={ICON.calendar} size={18} color={C.yellowInk} /></Circle>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt weight="800">{t('homeMissed')}</Txt>
            <Txt size={13} color={C.inkSoft}>{T(`كان ${when(journey!.last!.start, locale)} في ${journey!.last!.center}. اختاري وقتًا ثانيًا، وما راح نعرض نفس الموعد.`,
              `It was ${when(journey!.last!.start, locale)} at ${journey!.last!.center}. Pick another time; we won't offer the same one.`)}</Txt>
          </View></Row>
      </Card>}
      {invite?.campaign && !missed && <Card style={[st.banner, { borderColor: C.teal }]}>
        <Row gap={10}><Circle size={36} bg={C.mintSoft}><Icon d={ICON.shield} size={18} color={C.mint} /></Circle>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt size={12} weight="700" color={C.mint}>{t('homeCampaign')}</Txt>
            <Txt weight="800">{T(invite.campaign.title_ar, invite.campaign.title_en)}</Txt>
            <Txt size={13} color={C.inkSoft}>{T(`مواعيد مجانية لمدة ${invite.campaign.days} أيام، ${invite.campaign.window}.`, `Free places for ${invite.campaign.days} days, ${invite.campaign.window}.`)}</Txt>
          </View></Row>
      </Card>}
      {stage === 'booked' && journey?.current && <Card style={{ gap: 8 }}>
        <Txt weight="800">{t('oHaveBooking')}</Txt>
        <Txt size={14} color={C.inkSoft}>{when(journey.current.start, locale)} · {journey.current.center}</Txt>
        <Button title={t('viewPlan')} onPress={() => router.push('/plan')} />
      </Card>}
      {closed && stage !== undefined && <Card><Txt>{stage === 'completed'
        ? t('iStageDone')
        : t('oNoReferral')}</Txt></Card>}

      {!closed && stage !== 'booked' && <>
        <Txt size={17} weight="800">{'1. ' + t('oQ1')}</Txt>
        <View style={[st.chips, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
          {BARRIERS.map((b) => { const on = prefs.barrier === b.key;
            return <Pressable key={b.key} onPress={() => pick(b.key)} accessibilityRole="radio" accessibilityState={{ selected: on }}
              style={[st.chip, on && { backgroundColor: C.teal, borderColor: C.teal }]}>
              <Icon d={b.icon} size={16} color={on ? C.white : C.mint} /><Txt size={14} weight="700" color={on ? C.white : C.ink}>{t(b.label)}</Txt>
            </Pressable>; })}
        </View>

        <Txt size={17} weight="800">{'2. ' + t('oQ2')}</Txt>
        <Card style={{ gap: 12 }}>
          <Row><Txt style={{ flex: 1 }}>{t('oEvening')}</Txt><Switch value={prefs.evening} onValueChange={toggle('evening')} accessibilityLabel={t('oEvening')} /></Row>
          <Row><Txt style={{ flex: 1 }}>{t('oRide')}</Txt><Switch value={prefs.ride} onValueChange={toggle('ride')} accessibilityLabel={t('oRide')} /></Row>
          <Row><Txt style={{ flex: 1 }}>{t('oStepFree')}</Txt><Switch value={prefs.step_free} onValueChange={toggle('step_free')} accessibilityLabel={t('oStepFree')} /></Row>
          <View style={{ height: 1, backgroundColor: C.line }} />
          <Row><View style={{ flex: 1 }}><Txt>{t('oRemember')}</Txt></View>
            <Switch value={prefs.remember} onValueChange={toggle('remember')} accessibilityLabel={t('oRemember')} /></Row>
        </Card>
        <Button title={busy && !offers ? '…' : t('oShow')} onPress={() => { void search(); }} disabled={busy}
          icon={<Icon d={ICON.calendar} size={16} color={C.white} />} />
      </>}

      {busy && <ActivityIndicator color={C.mint} />}
      {offline && <Txt color={C.inkSoft}>{t('notNow')}</Txt>}
      {!!notice && <Txt color={C.inkSoft}>{notice}</Txt>}

      {offers && <>
        <Txt size={17} weight="800">{offers.length ? '3. ' + t('oPick') : t('oNone')}</Txt>
        {!offers.length && <Txt size={14} color={C.inkSoft}>{T('جرّبي تطفين أحد الخيارات، أو اطلبي اتصال من فريق الرعاية.', 'Try switching one option off, or ask the care team to call you.')}</Txt>}
        {offers.map((o, i) => (
          <Card key={o.offer_id} style={{ gap: 6, borderColor: i === 0 ? C.teal : C.edge }}>
            {i === 0 && <Pill text={t('oBest')} />}
            <Txt size={18} weight="800">{when(o.start, locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Txt>
            <Txt size={16} weight="700" color={C.mint}>{when(o.start, locale, { hour: 'numeric', minute: '2-digit' })}</Txt>
            <Row gap={6}><Icon d={ICON.pin} size={15} color={C.inkSoft} /><Txt size={14} style={{ flex: 1 }}>{o.center}</Txt></Row>
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              <Pill tone="gray" text={T(`${o.travel_minutes} دقيقة تقريبًا`, `about ${o.travel_minutes} min`)} />
              {o.ride && <Pill text={t('oRide')} />}
              {o.step_free && <Pill tone="gray" text={t('oStepFree')} />}
              <Pill tone="gray" text={t('homeFree')} />
            </Row>
            <View style={{ marginTop: 6 }}><Button title={t('oConfirm')} onPress={() => { void confirm(o); }} disabled={busy} /></View>
          </Card>
        ))}
        {support === 'offer_nurse_callback' && <Card style={{ gap: 8 }}>
          <Txt weight="800">{T('تبين ممرضة تكلمك قبل الموعد؟', 'Would you like a nurse to call before the visit?')}</Txt>
          <Txt size={14} color={C.inkSoft}>{T('تشرح لك الفحص وتجاوب على أسئلتك، بدون أي التزام.', 'She explains the check and answers your questions. No commitment.')}</Txt>
          {callbackSent ? <Pill text={t('oNurseSent')} />
            : <Button tone="ghost" title={t('oNurse')} onPress={() => { void askNurse(); }} />}
        </Card>}
        {support === 'offer_screening_information' && <Card style={{ gap: 6 }}>
          <Txt weight="800">{T('ليش الفحص وأنا ما أحس بشي؟', 'Why check if I feel fine?')}</Txt>
          <Txt size={14} color={C.inkSoft}>{T('الفحص المبكر يكشف المشكلة قبل ما تظهر أعراضها، ووقتها علاجها أسهل. وهو مجاني في المركز الصحي.',
            'Early screening finds a problem before symptoms appear, when it is easier to treat. It is free at the health center.')}</Txt>
        </Card>}
        {!offers.length && !callbackSent && <Button tone="ghost" title={t('oNurse')} onPress={() => { void askNurse(); }} />}
        {!offers.length && callbackSent && <Pill text={t('oNurseSent')} />}
      </>}

      <Pressable onPress={() => router.push('/screening-chat')} accessibilityRole="button" style={[st.link, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
        <Icon d={ICON.chat} size={16} color={C.mint} /><Txt size={14} weight="700" color={C.mint}>{T('تفضلين تكتبين لرفيدة بكلامك؟', 'Prefer to tell Rufaydah in your own words?')}</Txt>
      </Pressable>
    </Screen>
  );
}

const st = themed(() => StyleSheet.create({
  banner: { gap: 6, borderWidth: 1.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.pill, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.card },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', paddingVertical: 8 },
}));
