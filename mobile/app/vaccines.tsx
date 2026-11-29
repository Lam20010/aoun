// «اللقاحات»: what is due now, booking it at the person's health center, and the vaccination record.
import { useCallback, useState } from 'react';
import { useReadable } from '../src/ui/useReadable';
import { View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api, type VaccineBooking, type VaccineDose, type VaccineDue } from '../src/api';
import { useT, when } from '../src/i18n';
import { C } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Button, Card, Circle, Pill, Row, Txt } from '../src/ui/kit';

export default function Vaccines() {
  const { t, locale, pick } = useT();
  const [data, setData] = useState<{ record: VaccineDose[]; due: VaccineDue[]; booked: VaccineBooking[] }>();
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => { api.vaccines().then(setData).catch(() => setNote(t('notNow'))); }, [t]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setNote('');
    try { await fn(); load(); } catch { setNote(t('errGeneric')); } finally { setBusy(''); }
  };
  const day = (iso: string) => when(iso, locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const bookedCodes = new Set((data?.booked ?? []).map((b) => b.code));

  useReadable([t('xTitle'), ...(data?.booked ?? []).map((b) => t('xBooked') + ': ' + pick(b as never, 'name') + '، ' + when(b.start_local, locale)),
    ...(data?.due ?? []).map((d) => t('xDue') + ': ' + pick(d as never, 'name')),
    ...(data?.record ?? []).slice(0, 6).map((r) => pick(r as never, 'name') + '، ' + t('xDose', { n: r.dose }) + '، ' + day(r.given_at))]);
  return (
    <Screen title={t('xTitle')}>
      {!!note && <Txt color={C.redInk}>{note}</Txt>}
      {(data?.booked ?? []).map((b) => (
        <Card key={b.id} style={{ gap: 6, borderColor: C.teal, borderWidth: 1.5 }}>
          <Pill text={t('xBooked')} />
          <Txt size={17} weight="700">{pick(b as never, 'name')}</Txt>
          <Txt color={C.inkSoft}>{when(b.start_local, locale)} · {pick(b as never, 'place')}</Txt>
          <Txt size={12} color={C.muted}>{b.sehhaty_ref}</Txt>
          <Button tone="ghost" title={busy === b.id ? '…' : t('xCancel')} onPress={() => { void run(b.id, () => api.cancelVaccine(b.id)); }} />
        </Card>
      ))}

      <Txt size={16} weight="700">{t('xDue')}</Txt>
      {data && !data.due.length && <Card><Txt color={C.muted}>{t('xNone')}</Txt></Card>}
      {(data?.due ?? []).map((d) => (
        <Card key={d.code}>
          <Row gap={12}>
            <Circle size={40} bg={C.mintSoft}><Icon d={ICON.syringe} size={18} color={C.mint} /></Circle>
            <View style={{ flex: 1 }}>
              <Txt weight="700">{pick(d as never, 'name')}</Txt>
              <Txt size={12} color={C.muted}>{d.last ? t('xLast', { d: day(d.last) }) : t('xNever')}</Txt>
            </View>
            {!bookedCodes.has(d.code) && <View style={{ minWidth: 92 }}>
              <Button title={busy === d.code ? '…' : t('xBook')} onPress={() => { void run(d.code, () => api.bookVaccine(d.code)); }} />
            </View>}
          </Row>
        </Card>
      ))}

      <Txt size={16} weight="700">{t('xRecord')}</Txt>
      <Card style={{ paddingVertical: 4 }}>
        {(data?.record ?? []).map((r, i, all) => (
          <Row key={r.code + r.dose + r.given_at} style={{ paddingVertical: 10, borderBottomWidth: i === all.length - 1 ? 0 : 1, borderBottomColor: C.line }}>
            <View style={{ flex: 1 }}>
              <Txt weight="600">{pick(r as never, 'name')}</Txt>
              <Txt size={12} color={C.muted}>{t('xDose', { n: r.dose })} · {pick(r as never, 'place')}</Txt>
            </View>
            <Txt size={13} color={C.inkSoft}>{day(r.given_at)}</Txt>
          </Row>
        ))}
      </Card>
    </Screen>
  );
}
