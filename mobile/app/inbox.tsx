// «رسائل عون»: what the follow-up agent delivered: screening invitations, Ministry campaigns in the district,
// day-before reminders, and a fresh invitation after a missed visit. Each one leads to the next step.
import { useCallback, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { api, type InboxMessage, type Journey } from '../src/api';
import { useT, when } from '../src/i18n';
import { C } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Button, Card, Circle, Pill, Row, Txt } from '../src/ui/kit';

export default function Inbox() {
  const { lang, locale } = useT();
  const T = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const [items, setItems] = useState<InboxMessage[]>();
  const [journey, setJourney] = useState<Journey>();
  const [error, setError] = useState(false);
  const load = useCallback(() => {
    setError(false);
    Promise.all([api.inbox(), api.journey()]).then(([box, j]) => { setItems(box.messages); setJourney(j); }).catch(() => setError(true));
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const stage = journey?.stage;
  const canChoose = stage === 'invited' || stage === 'missed' || stage === 'due';
  const status: Record<string, [string, string]> = {
    invited: [T('وصلتك دعوة للفحص المبكر. اختاري وقتك.', 'You are invited to an early screening. Choose a time.'), ICON.bell],
    due: [T('فحصك المبكر مستحق.', 'Your early screening is due.'), ICON.calendar],
    booked: [T('موعدك محجوز، ونذكّرك قبله بيوم.', 'Your visit is booked. We remind you the day before.'), ICON.check],
    missed: [T('فاتك الموعد. اختاري وقتًا ثانيًا متى ما ناسبك.', 'You missed the visit. Pick another time when it suits you.'), ICON.clock],
    completed: [T('فحصك مكتمل وأكدته العيادة.', 'Your screening is complete and verified by the clinic.'), ICON.check],
  };
  const head = stage ? status[stage] : undefined;

  const card = (m: InboxMessage) => {
    const v = m.visit;
    let icon = ICON.bell, title = '', body = '', cta: [string, () => void] | null = null;
    if (m.kind === 'screening_invitation') {
      title = T('دعوة للفحص المبكر', 'Early screening invitation');
      body = T('من وزارة الصحة عبر صحتي: فحصك مستحق ومجاني. قولي لنا وش يناسبك ونرتب لك.', 'From the Ministry via Sehhaty: your free screening is due. Tell us what suits you.');
      if (canChoose) cta = [T('رتّبي موعدك', 'Arrange your visit'), () => router.push('/offers')];
    } else if (m.kind === 'campaign_invitation' && m.campaign) {
      icon = ICON.shield;
      title = T(m.campaign.title_ar, m.campaign.title_en);
      body = T(`اعتمدت وزارة الصحة مواعيد إضافية في حيّك لمدة ${m.campaign.days} أيام (${m.campaign.window}). المكان محجوز لك حتى تختارين.`,
        `The Ministry approved extra places in your district for ${m.campaign.days} days (${m.campaign.window}).`);
      if (m.campaign.active && canChoose) cta = [T('اختاري وقتك', 'Choose your time'), () => router.push({ pathname: '/offers', params: { campaign: m.campaign_id ?? '' } })];
      else if (!m.campaign.active) body += T(' انتهت الحملة.', ' This campaign has ended.');
    } else if (m.kind === 'appointment_reminder' && v) {
      icon = ICON.calendar;
      title = T('تذكير بموعدك', 'Visit reminder');
      body = `${when(v.start, locale)} · ${v.center}`;
      if (v.status === 'confirmed') cta = [T('عرض الخطة والطريق', 'Plan and directions'), () => router.push('/plan')];
    } else if (m.kind === 'rebooking_invitation') {
      icon = ICON.clock;
      title = T('فاتك موعدك', 'You missed your visit');
      body = v ? T(`كان ${when(v.start, locale)}. ولا يهمك، نرتب لك وقت ثاني.`, `It was ${when(v.start, locale)}. No problem, let's find another time.`)
        : T('نرتب لك وقت ثاني.', 'Let\'s find another time.');
      if (stage === 'missed' || stage === 'due') cta = [T('اختاري وقتًا ثانيًا', 'Pick another time'), () => router.push('/offers')];
    }
    return (
      <Card key={m.id} style={{ gap: 8 }}>
        <Row gap={10}>
          <Circle size={38} bg={m.kind === 'rebooking_invitation' ? C.yellow : C.mintSoft}><Icon d={icon} size={18} color={m.kind === 'rebooking_invitation' ? C.yellowInk : C.mint} /></Circle>
          <View style={{ flex: 1 }}>
            <Txt weight="800">{title}</Txt>
            <Txt size={12} color={C.muted}>{when(m.delivered_at, locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Txt>
          </View>
        </Row>
        <Txt size={14} color={C.inkSoft}>{body}</Txt>
        {cta && <Button title={cta[0]} onPress={cta[1]} />}
      </Card>
    );
  };

  return (
    <Screen title={T('رسائل عون', 'Aoun inbox')}>
      {head && <Card style={{ gap: 6, borderColor: C.teal, borderWidth: 1.5 }}>
        <Row gap={10}><Icon d={head[1]} size={20} color={C.mint} /><Txt weight="800" style={{ flex: 1 }}>{head[0]}</Txt></Row>
        {stage === 'booked' && journey?.current && <Txt size={14} color={C.inkSoft}>{when(journey.current.start, locale)} · {journey.current.center}</Txt>}
        {!!journey?.callback_at && <Pill text={T('طلبتِ اتصال من ممرضة', 'Nurse callback requested')} />}
      </Card>}
      {!items && !error && <ActivityIndicator color={C.mint} />}
      {error && <Card><Txt>{T('تعذّر تحميل الرسائل.', 'Could not load messages.')}</Txt><Button tone="ghost" title={T('حاولي مرة ثانية', 'Try again')} onPress={load} /></Card>}
      {items?.map(card)}
      {items && !items.length && <Card><Txt color={C.inkSoft}>{T('ما وصلتك رسائل بعد. أول ما يصير فحصك مستحق بتوصلك دعوة هنا.', 'No messages yet. When your screening is due, the invitation arrives here.')}</Txt></Card>}
      <Button tone="ghost" title={T('رسائل طبيبك', 'Messages from your doctor')} onPress={() => router.push('/messages')} icon={<Icon d={ICON.chat} size={16} color={C.mint} />} />
    </Screen>
  );
}
