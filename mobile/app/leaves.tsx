// «الإجازات والتقارير»: sick leaves from Sehhaty and medical reports from the health record.
import { useCallback, useState } from 'react';
import { useReadable } from '../src/ui/useReadable';
import { View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, type Leave } from '../src/api';
import { useT, when } from '../src/i18n';
import { C } from '../src/theme';
import type { Rec } from '../src/types';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Card, Circle, Row, Segments, Txt } from '../src/ui/kit';

export default function Leaves() {
  const { t, locale, pick } = useT();
  const params = useLocalSearchParams<{ seg?: string }>();
  const [seg, setSeg] = useState<'leaves' | 'reports'>(params.seg === 'reports' ? 'reports' : 'leaves');
  const [leaves, setLeaves] = useState<Leave[]>();
  const [reports, setReports] = useState<Rec[]>();
  const [note, setNote] = useState('');
  useFocusEffect(useCallback(() => {
    api.leaves().then((d) => setLeaves(d.leaves)).catch(() => setNote(t('notNow')));
    api.records().then((d) => setReports(d.records.filter((r) => r.kind === 'report' || r.kind === 'visit' || r.kind === 'imaging'))).catch(() => {});
  }, [t]));
  const day = (iso: string) => when(iso, locale, { day: 'numeric', month: 'short', year: 'numeric' });

  useReadable([t('lTitle'), ...(seg === 'leaves' ? (leaves ?? []).map((l) => t('lDays', { n: l.days }) + '، ' + day(l.start) + '، ' + pick(l as never, 'place'))
    : (reports ?? []).map((r) => pick(r as never, 'title') + '، ' + pick(r as never, 'summary')))]);
  return (
    <Screen title={t('lTitle')}>
      <Segments value={seg} onChange={setSeg} items={[{ key: 'leaves', label: t('lLeaves') }, { key: 'reports', label: t('lReports') }]} />
      {!!note && <Txt color={C.redInk}>{note}</Txt>}
      {seg === 'leaves' && <>
        {leaves && !leaves.length && <Card><Txt color={C.muted}>{t('lNone')}</Txt></Card>}
        {(leaves ?? []).map((l) => (
          <Card key={l.id} style={{ gap: 6 }}>
            <Row gap={12}>
              <Circle size={40} bg={C.mintSoft}><Icon d={ICON.leave} size={18} color={C.mint} /></Circle>
              <View style={{ flex: 1 }}>
                <Txt weight="700">{t('lDays', { n: l.days })}</Txt>
                <Txt size={13} color={C.inkSoft}>{day(l.start)} – {day(l.end)}</Txt>
              </View>
            </Row>
            <Txt size={13} color={C.inkSoft}>{pick(l as never, 'place')} · {pick(l as never, 'doctor')}</Txt>
            <Txt size={12} color={C.muted}>{t('lRef')}: {l.ref}</Txt>
          </Card>
        ))}
      </>}
      {seg === 'reports' && <>
        {reports && !reports.length && <Card><Txt color={C.muted}>{t('lNoReports')}</Txt></Card>}
        {(reports ?? []).map((r) => (
          <Card key={r.id} style={{ gap: 4 }}>
            <Row gap={12}>
              <Circle size={40} bg={C.mintSoft}><Icon d={ICON.doc} size={18} color={C.mint} /></Circle>
              <View style={{ flex: 1 }}>
                <Txt weight="700">{pick(r as never, 'title')}</Txt>
                <Txt size={12} color={C.muted}>{pick(r.facility as never, 'name')} · {day(r.taken_at)}</Txt>
              </View>
            </Row>
            {!!pick(r as never, 'summary') && <Txt size={13} color={C.inkSoft}>{pick(r as never, 'summary')}</Txt>}
          </Card>
        ))}
      </>}
    </Screen>
  );
}
