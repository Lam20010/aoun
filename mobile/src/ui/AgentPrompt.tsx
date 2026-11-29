// The agent, inline at the top of home (like Sehhaty's «Ask Health Advisor», but it talks, acts and
// suggests): type or talk to رُفيدة/رفيد, tap a suggestion, and see the last reply right here.
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Avatar } from './Avatar';
import { HScroll } from './HScroll';
import { Icon, ICON } from './Icon';
import { Row, Txt } from './kit';
import { appAssistant } from '../agents/appAssistant';
import { useT } from '../i18n';
import { useApp } from '../store';
import { useAgentSession } from '../voice/AgentSession';

export function AgentPrompt({ suggestions }: { suggestions: string[] }) {
  const { t, rtl } = useT();
  const voice = useApp((s) => s.voice);
  const session = useAgentSession();
  const mine = session.active?.key === appAssistant.key;
  const live = mine && session.status === 'connected';
  const [draft, setDraft] = useState('');
  const pending = useRef<string | null>(null);
  const name = t(voice === 'f' ? 'female' : 'male');

  useEffect(() => {
    if (live && pending.current) { session.send(pending.current); pending.current = null; }
  }, [live, session]);

  const ask = (text: string) => {
    const v = text.trim(); if (!v) return;
    setDraft('');
    if (live) session.send(v); else { pending.current = v; void session.start(appAssistant.key); }
  };
  const talk = () => (mine ? session.stop() : void session.start(appAssistant.key));
  const state = !mine ? '' : session.status === 'connecting' ? t('connecting') : session.status === 'error' ? t('couldNotCall')
    : session.speaking ? (rtl ? 'تتكلم…' : 'Speaking…') : (rtl ? 'تسمعك…' : 'Listening…');

  return (
    <View style={{ gap: 10 }}>
      <View style={s.box}>
        <Row gap={10}>
          <Pressable onPress={() => router.push('/assistant')} accessibilityRole="button" accessibilityLabel={t('assistantMenu')}>
            <LinearGradient colors={['#59C2F9', '#1574AD']} style={s.ava}><Avatar size={40} talking={live && session.speaking} /></LinearGradient>
          </Pressable>
          <View style={s.sep} />
          <TextInput value={draft} onChangeText={setDraft} onSubmitEditing={() => ask(draft)} returnKeyType="send"
            placeholder={rtl ? `اسألي ${name}… أو قولي «احجزي لي»` : `Ask ${name}… or say “book for me”`} placeholderTextColor="rgba(255,255,255,.55)"
            style={[s.input, { textAlign: rtl ? 'right' : 'left' }]} accessibilityLabel={t('typeHere')} />
          <Pressable onPress={draft.trim() ? () => ask(draft) : talk} accessibilityRole="button"
            accessibilityLabel={draft.trim() ? t('send') : name} style={[s.go, mine && !draft.trim() ? { backgroundColor: '#F2B33D' } : null]}>
            <Icon d={draft.trim() ? (rtl ? ICON.arrowLeft : 'M5 12h14M13 6l6 6-6 6') : ICON.mic} size={20} color="#FFFFFF" />
          </Pressable>
        </Row>
        {mine && (
          <View style={s.reply}>
            <Row gap={6}><View style={[s.live, { backgroundColor: live ? '#59C2F9' : '#F2B33D' }]} /><Txt size={12} weight="700" color="#59C2F9">{name} · {state}</Txt></Row>
            {!!session.lastReply && <Txt size={14} color="#FFFFFF" lines={3}>{session.lastReply}</Txt>}
          </View>
        )}
      </View>
      <HScroll gap={8} pad={0}>
        {suggestions.map((x) => (
          <Pressable key={x} onPress={() => ask(x)} accessibilityRole="button" style={s.chip}>
            <Icon d={ICON.spark} size={13} color="#59C2F9" /><Txt size={13} weight="600" color="#FFFFFF">{x}</Txt>
          </Pressable>
        ))}
      </HScroll>
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: 'rgba(255,255,255,.08)', borderRadius: 26, borderWidth: 1, borderColor: 'rgba(255,255,255,.12)', padding: 10, gap: 10 },
  ava: { width: 44, height: 44, borderRadius: 22, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  sep: { width: 1, height: 30, backgroundColor: 'rgba(89,194,249,.45)' },
  input: { flex: 1, height: 44, color: '#FFFFFF', fontSize: 16 },
  go: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#1574AD', alignItems: 'center', justifyContent: 'center' },
  reply: { backgroundColor: 'rgba(0,0,0,.22)', borderRadius: 16, padding: 10, gap: 4 },
  live: { width: 8, height: 8, borderRadius: 4 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,.1)', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,.12)' },
});
