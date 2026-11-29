// «رسائل عون»: what the follow-up agent delivered: screening invitations, Ministry campaigns in the district,
// day-before reminders, and a fresh invitation after a missed visit. Each one leads to the next step.
import { useCallback, useState } from 'react';
import { useReadable } from '../src/ui/useReadable';
import { ActivityIndicator, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { api, type InboxMessage, type Journey } from '../src/api';
import { useT, when } from '../src/i18n';
import { C } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Button, Card, Circle, Pill, Row, Txt } from '../src/ui/kit';

export default function Inbox() {
  const { t, locale } = useT();
  const { T } = useT();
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
    invited: [t('iStageInvited'), ICON.bell],
    due: [t('homeDue'), ICON.calendar],
    booked: [t('iStageBooked'), ICON.check],
    missed: [t('oMissed'), ICON.clock],
    completed: [t('iStageDone'), ICON.check],
  };
  const head = stage ? status[stage] : undefined;

  const card = (m: InboxMessage) => {
    const v = m.visit;
    let icon = ICON.bell, title = '', body = '', cta: [string, () => void] | null = null;
    if (m.kind === 'screening_invitation') {
      title = t('iInvite');
      body = t('iInviteBody');
      if (canChoose) cta = [t('svcArrange'), () => router.push('/offers')];
    } else if (m.kind === 'campaign_invitation' && m.campaign) {
      icon = ICON.shield;
      title = T(m.campaign.title_ar, m.campaign.title_en);
      body = t('iCampaignBody', { n: m.campaign.days }) + ' ' + m.campaign.window;
      if (m.campaign.active && canChoose) cta = [t('homeChoose'), () => router.push({ pathname: '/offers', params: { campaign: m.campaign_id ?? '' } })];
      else if (!m.campaign.active) body += ' · ' + t('iEnded');
    } else if (m.kind === 'appointment_reminder' && v) {
      icon = ICON.calendar;
      title = t('iReminder');
      body = `${when(v.start, locale)} · ${v.center}`;
      if (v.status === 'confirmed') cta = [t('viewPlan'), () => router.push('/plan')];
    } else if (m.kind === 'rebooking_invitation') {
      icon = ICON.clock;
      title = t('iRebook');
      body = v ? when(v.start, locale) + ' · ' + v.center : '';
      if (stage === 'missed' || stage === 'due') cta = [t('homeChoose'), () => router.push('/offers')];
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

  useReadable([t('iTitle'), ...(head ? [head[0]] : []), ...(items ?? []).slice(0, 5).map((m) => ({ screening_invitation: t('iInvite'), campaign_invitation: t('homeCampaign'),
    appointment_reminder: t('iReminder'), rebooking_invitation: t('iRebook') } as Record<string, string>)[m.kind] + (m.visit ? '، ' + when(m.visit.start, locale) : ''))]);
  return (
    <Screen title={t('iTitle')}>
      {head && <Card style={{ gap: 6, borderColor: C.teal, borderWidth: 1.5 }}>
        <Row gap={10}><Icon d={head[1]} size={20} color={C.mint} /><Txt weight="800" style={{ flex: 1 }}>{head[0]}</Txt></Row>
        {stage === 'booked' && journey?.current && <Txt size={14} color={C.inkSoft}>{when(journey.current.start, locale)} · {journey.current.center}</Txt>}
        {!!journey?.callback_at && <Pill text={t('oNurseSent')} />}
      </Card>}
      {!items && !error && <ActivityIndicator color={C.mint} />}
      {error && <Card><Txt>{t('notNow')}</Txt><Button tone="ghost" title={t('retry')} onPress={load} /></Card>}
      {items?.map(card)}
      {items && !items.length && <Card><Txt color={C.inkSoft}>{t('iNone')}</Txt></Card>}
      <Button tone="ghost" title={t('svcMessages')} onPress={() => router.push('/messages')} icon={<Icon d={ICON.chat} size={16} color={C.mint} />} />
    </Screen>
  );
}
