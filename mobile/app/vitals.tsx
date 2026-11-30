// «القراءات الحيوية»: blood pressure, sugar, weight (with BMI) and waist, from the clinic and from the person.
// The server reads each number against common adult ranges; a very high blood pressure shows what to do.
import { useCallback, useState } from 'react';
import { useReadable } from '../src/ui/useReadable';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api, ApiError, type Flag, type Vital } from '../src/api';
import { useT, when } from '../src/i18n';
import { C, R, themed } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Button, Card, Pill, Row, Segments, Txt, useInputFont } from '../src/ui/kit';

type Kind = Vital['kind'];
const KINDS: { kind: Kind; label: 'vBp' | 'vGlucose' | 'vWeight' | 'vWaist'; unit: string; icon: string }[] = [
  { kind: 'bp', label: 'vBp', unit: 'mmHg', icon: ICON.pulse },
  { kind: 'glucose', label: 'vGlucose', unit: 'mg/dL', icon: ICON.drop },
  { kind: 'weight', label: 'vWeight', unit: 'kg', icon: ICON.chart },
  { kind: 'waist', label: 'vWaist', unit: 'cm', icon: ICON.heart },
];

function FlagPill({ flag }: { flag: Flag }) {
  const { t } = useT();
  if (!flag) return null;
  const tone = flag === 'normal' ? 'mint' : flag === 'high' || flag === 'urgent' ? 'red' : 'amber';
  return <Pill tone={tone} text={flag === 'urgent' ? t('vVeryHigh') : t(flag)} />;
}

const value = (v: Vital) => (v.kind === 'bp' ? `${Math.round(v.v1)}/${Math.round(v.v2 ?? 0)}` : String(Math.round(v.v1 * 10) / 10));

export default function Vitals() {
  const { t, locale, rtl } = useT();
  const font = useInputFont();
  const [data, setData] = useState<{ latest: Partial<Record<Kind, Vital>>; history: Vital[] }>();
  const [kind, setKind] = useState<Kind>('bp');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [ctx, setCtx] = useState<'fasting' | 'random'>('fasting');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [urgent, setUrgent] = useState(false);
  const load = useCallback(() => { api.vitals().then(setData).catch(() => setNote(t('notNow'))); }, [t]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const meta = KINDS.find((k) => k.kind === kind)!;
  const save = async () => {
    const v1 = Number(a.replace(',', '.')), v2 = b ? Number(b.replace(',', '.')) : undefined;
    if (!v1 || (kind === 'bp' && !v2)) { setNote(t('vBad')); return; }
    setBusy(true); setNote('');
    try {
      const r = await api.addVital({ kind, v1, v2, context: kind === 'glucose' ? ctx : undefined });
      setUrgent(r.flag === 'urgent'); setA(''); setB(''); load();
    } catch (e) { setNote(e instanceof ApiError && e.status === 422 ? t('vBad') : t('errGeneric')); }
    finally { setBusy(false); }
  };
  const input = (val: string, set: (s: string) => void, ph: string) => (
    <View style={{ flex: 1, minWidth: 0 }}>
      <TextInput value={val} onChangeText={set} keyboardType="decimal-pad" placeholder={ph} placeholderTextColor={C.muted} maxLength={6}
        style={[s.input, font, { textAlign: rtl ? 'right' : 'left' }]} accessibilityLabel={ph} />
    </View>
  );
  const history = (data?.history ?? []).filter((v) => v.kind === kind).slice(0, 8);

  const reading = data?.latest[kind];
  useReadable([t(meta.label) + '، ' + (reading ? [value(reading) + ' ' + meta.unit,
    reading.flag ? (reading.flag === 'urgent' ? t('vVeryHigh') : t(reading.flag)) : ''].filter(Boolean).join('، ') : t('vNone'))]);

  return (
    <Screen title={t('vTitle')}>
      <View style={[s.grid, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
        {KINDS.map((k) => { const v = data?.latest[k.kind]; const on = k.kind === kind;
          return (
            <Pressable key={k.kind} onPress={() => { setKind(k.kind); setA(''); setB(''); setNote(''); }} accessibilityRole="button" accessibilityState={{ selected: on }}
              style={[s.tile, on && { borderColor: C.teal }]}>
              <Row gap={6}><Icon d={k.icon} size={16} color={C.mint} /><Txt size={13} color={C.inkSoft}>{t(k.label)}</Txt></Row>
              <Txt size={22} weight="700">{v ? value(v) : '—'} <Txt size={12} color={C.muted}>{v ? k.unit : ''}</Txt></Txt>
              {v?.kind === 'weight' && v.bmi ? <Txt size={12} color={C.inkSoft}>{t('vBmi', { n: v.bmi })}</Txt> : null}
              <FlagPill flag={v?.flag ?? null} />
            </Pressable>
          ); })}
      </View>
      {urgent && <Card style={{ backgroundColor: C.redBg, borderColor: C.redBg }}><Txt weight="700" color={C.redInk}>{t('vUrgent')}</Txt></Card>}

      <Card style={{ gap: 10 }}>
        <Txt size={16} weight="700">{t('vAdd')} · {t(meta.label)}</Txt>
        {kind === 'bp' && <Row gap={8}>{input(a, setA, t('vSys'))}{input(b, setB, t('vDia'))}</Row>}
        {kind === 'glucose' && <>{input(a, setA, 'mg/dL')}
          <Segments value={ctx} onChange={setCtx} items={[{ key: 'fasting', label: t('vFasting') }, { key: 'random', label: t('vRandom') }]} /></>}
        {kind === 'weight' && <Row gap={8}>{input(a, setA, 'kg')}{input(b, setB, t('vHeight'))}</Row>}
        {kind === 'waist' && input(a, setA, 'cm')}
        {!!note && <Txt size={13} color={C.redInk}>{note}</Txt>}
        <Button title={busy ? '…' : t('vSave')} onPress={() => { void save(); }} disabled={busy} />
      </Card>

      <Txt size={16} weight="700">{t('vHistory')}</Txt>
      <Card style={{ paddingVertical: 4 }}>
        {history.length ? history.map((v, i) => (
          <Row key={v.id} style={[s.row, i === history.length - 1 && { borderBottomWidth: 0 }]}>
            <View style={{ flex: 1 }}>
              <Txt size={16} weight="600">{value(v)} <Txt size={12} color={C.muted}>{meta.unit}</Txt></Txt>
              <Txt size={12} color={C.muted}>{when(v.taken_at, locale, { day: 'numeric', month: 'short' })} · {v.source === 'clinic' ? t('vClinic') : t('vMe')}
                {v.context ? ' · ' + (v.context === 'fasting' ? t('vFasting') : t('vRandom')) : ''}</Txt>
            </View>
            <FlagPill flag={v.flag} />
          </Row>
        )) : <Txt color={C.muted} style={{ paddingVertical: 12 }}>{t('vNone')}</Txt>}
      </Card>
      <Txt size={12} color={C.muted}>{t('vNote')}</Txt>
    </Screen>
  );
}

const s = themed(() => StyleSheet.create({
  grid: { flexWrap: 'wrap', gap: 10 },
  tile: { width: '48%', flexGrow: 1, backgroundColor: C.card, borderRadius: R.tile, borderWidth: 1.5, borderColor: C.edge, padding: 14, gap: 4 },
  input: { width: '100%', height: 48, borderRadius: 12, borderWidth: 1, borderColor: C.edge, backgroundColor: C.bg, paddingHorizontal: 12, fontSize: 16, color: C.ink },
  row: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
}));
