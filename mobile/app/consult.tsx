// «استشارة مرئية»: a free video visit with a doctor of the person's health center, booked through Sehhaty.
import { useCallback, useState } from 'react';
import { useReadable } from '../src/ui/useReadable';
import { Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api, ApiError, type Consult, type ConsultDoctor } from '../src/api';
import { useT, when } from '../src/i18n';
import { C, R, themed } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Button, Card, Circle, Pill, Row, Txt } from '../src/ui/kit';

type Data = { upcoming: Consult[]; past: Consult[]; doctors: ConsultDoctor[]; reasons: { code: string; ar: string; en: string }[] };

export default function ConsultScreen() {
  const { t, lang, locale, rtl, pick } = useT();
  const [data, setData] = useState<Data>();
  const [reason, setReason] = useState('screening_question');
  const [doctor, setDoctor] = useState<string>();
  const [time, setTime] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(() => { api.consults().then((d) => { setData(d); setTime(undefined); }).catch(() => setNote(t('notNow'))); }, [t]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const doc = data?.doctors.find((d) => d.id === doctor) ?? data?.doctors[0];

  const book = async () => {
    if (!doc || !time || busy) return;
    setBusy(true); setNote('');
    try { await api.bookConsult(doc.id, time, reason); load(); }
    catch (e) { setNote(e instanceof ApiError && e.detail === 'already_booked' ? t('cBusy') : e instanceof ApiError && e.status === 409 ? t('cTaken') : t('errGeneric')); load(); }
    finally { setBusy(false); }
  };
  const cancel = async (id: string) => {
    setBusy(true);
    try { await api.cancelConsult(id); load(); } catch { setNote(t('errGeneric')); } finally { setBusy(false); }
  };
  const dir = { flexDirection: rtl ? 'row-reverse' : 'row' } as const;
  const up = data?.upcoming[0];

  useReadable([t('cTitle'), t('cFree'), ...(up ? [t('cUpcoming') + ': ' + pick(up.doctor as never, 'name') + '، ' + when(up.start, locale)] :
    (data?.doctors ?? []).map((d) => pick(d as never, 'name') + '، ' + pick(d as never, 'specialty')))]);
  return (
    <Screen title={t('cTitle')}>
      <Pill text={t('cFree')} />
      {up && <Card style={{ gap: 8, borderColor: C.teal, borderWidth: 1.5 }}>
        <Txt size={13} weight="700" color={C.mint}>{t('cUpcoming')}</Txt>
        <Row gap={12}>
          <Circle size={44} bg={C.mintSoft}><Icon d={ICON.video} size={20} color={C.mint} /></Circle>
          <View style={{ flex: 1 }}>
            <Txt size={17} weight="700">{pick(up.doctor as never, 'name')}</Txt>
            <Txt size={13} color={C.inkSoft}>{pick(up.doctor as never, 'specialty')} · {lang === 'ar' ? up.reason_ar : up.reason_en}</Txt>
          </View>
        </Row>
        <Txt size={16} weight="600">{when(up.start, locale)}</Txt>
        <Txt size={13} color={C.muted}>{t('cJoinNote')} · {up.sehhaty_ref}</Txt>
        <Button tone="ghost" title={t('cCancel')} onPress={() => { void cancel(up.id); }} disabled={busy} />
      </Card>}

      {!up && data && <>
        <Txt size={16} weight="700">{t('cReason')}</Txt>
        <View style={[s.wrap, dir]}>
          {data.reasons.map((r) => <Pressable key={r.code} onPress={() => setReason(r.code)} style={[s.chip, reason === r.code && s.on]}
            accessibilityRole="radio" accessibilityState={{ selected: reason === r.code }}>
            <Txt size={13} weight="600" color={reason === r.code ? C.white : C.ink}>{lang === 'ar' ? r.ar : r.en}</Txt></Pressable>)}
        </View>
        <Txt size={16} weight="700">{t('cDoctor')}</Txt>
        {data.doctors.map((d) => { const on = d.id === doc?.id;
          return <Pressable key={d.id} onPress={() => { setDoctor(d.id); setTime(undefined); }} accessibilityRole="radio" accessibilityState={{ selected: on }}>
            <Card style={[{ paddingVertical: 12 }, on && { borderColor: C.teal, borderWidth: 1.5 }]}>
              <Row gap={10}><Circle size={36} bg={C.mintSoft}><Icon d={ICON.people} size={16} color={C.mint} /></Circle>
                <View style={{ flex: 1 }}><Txt weight="700">{pick(d as never, 'name')}</Txt><Txt size={12} color={C.muted}>{pick(d as never, 'specialty')}</Txt></View>
                {on && <Icon d={ICON.check} size={18} color={C.mint} />}</Row>
            </Card></Pressable>; })}
        <Txt size={16} weight="700">{t('cTime')}</Txt>
        <View style={[s.wrap, dir]}>
          {(doc?.times ?? []).map((x) => <Pressable key={x} onPress={() => setTime(x)} style={[s.chip, time === x && s.on]}
            accessibilityRole="radio" accessibilityState={{ selected: time === x }}>
            <Txt size={13} weight="600" color={time === x ? C.white : C.ink}>{when(x, locale, { weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Txt></Pressable>)}
        </View>
        {!!note && <Txt color={C.redInk}>{note}</Txt>}
        <Button title={busy ? '…' : t('cBook')} onPress={() => { void book(); }} disabled={!time || busy} icon={<Icon d={ICON.video} size={16} color={C.white} />} />
      </>}

      {!!data?.past.length && <>
        <Txt size={16} weight="700">{t('cPast')}</Txt>
        {data.past.map((c) => <Card key={c.id}><Txt weight="600">{pick(c.doctor as never, 'name')}</Txt>
          <Txt size={12} color={C.muted}>{when(c.start, locale, { day: 'numeric', month: 'short' })} · {lang === 'ar' ? c.reason_ar : c.reason_en}</Txt></Card>)}
      </>}
    </Screen>
  );
}

const s = themed(() => StyleSheet.create({
  wrap: { flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: R.pill, borderWidth: 1.5, borderColor: C.edge, backgroundColor: C.card },
  on: { backgroundColor: C.teal, borderColor: C.teal },
}));
