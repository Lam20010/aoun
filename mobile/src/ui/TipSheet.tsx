// An awareness card opened as a bottom sheet: the facts, listen to it, and book the check if it has one.
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Speech from '../voice/deviceSpeech';
import { Icon, ICON } from './Icon';
import { Button, Row, Txt } from './kit';
import { C, themed, tile } from '../theme';
import { langInfo, useT } from '../i18n';
import { L, type Tip } from '../data/awareness';

export function TipSheet({ tip, onClose }: { tip: Tip | null; onClose: () => void }) {
  const { lang } = useT();
  const insets = useSafeAreaInsets();
  const { T } = useT();
  const say = (text: string) => { try { Speech.stop(); Speech.speak(text, { language: langInfo(lang).speech, rate: 0.95 }); } catch {} };
  return (
    <Modal visible={!!tip} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.scrim} onPress={onClose} />
      {tip && (
        <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={[s.icon, { backgroundColor: tile(tip.c, tip.ink)[0] }]}><Icon d={tip.icon} size={24} color={tile(tip.c, tip.ink)[1]} /></View>
          <Txt size={12} weight="700" color={tile(tip.c, tip.ink)[1]}>{L(tip.tag, lang)}</Txt>
          <Txt size={22} weight="800">{L(tip.title, lang)}</Txt>
          {tip.facts.map((f, i) => (
            <Row key={i} gap={10} style={{ alignItems: 'flex-start' }}><View style={[s.bullet, { backgroundColor: tile(tip.c, tip.ink)[1] }]} /><Txt size={15} style={{ flex: 1 }}>{L(f, lang)}</Txt></Row>
          ))}
          <Row gap={8} style={{ marginTop: 6 }}>
            <View style={{ flex: 1 }}><Button title={T('اسمعيها', 'Listen')} tone="ghost" onPress={() => say([L(tip.title, lang), ...tip.facts.map((f) => L(f, lang))].join('. '))} icon={<Icon d={ICON.mic} size={16} />} /></View>
            {tip.screening && <View style={{ flex: 1 }}><Button title={T('احجزي فحصك', 'Book a check')} onPress={() => { onClose(); router.push('/booking'); }} /></View>}
          </Row>
          <Txt size={11} color={C.muted}>{T('معلومات عامة من برامج الكشف المبكر. طبيبك يحدد اللي يناسبك.', 'General early-screening guidance. Your doctor decides what suits you.')}</Txt>
        </View>
      )}
    </Modal>
  );
}

const s = themed(() => StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,35,54,.35)' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, gap: 10 },
  icon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  bullet: { width: 7, height: 7, borderRadius: 4, marginTop: 8 },
}));
