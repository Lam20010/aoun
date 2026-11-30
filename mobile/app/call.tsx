import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AounLogo } from '../src/ui/AounLogo';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, ICON } from '../src/ui/Icon';
import { Card, Circle, Row, Txt, useInputFont } from '../src/ui/kit';
import { captionParts } from '../src/voice/turns';
import { Orb } from '../src/ui/Orb';
import { C, callColors as B, R, themed } from '../src/theme';
import { useT, when } from '../src/i18n';
import { useApp } from '../src/store';
import { planRows } from '../src/data/plan';
import { NativeVoiceCall, nativeCallAudio } from '../src/voice/NativeVoiceCall';
import { BookingVoiceRetry } from '../src/voice/BookingVoiceRetry';
import { useAgentSession } from '../src/voice/AgentSession';

const VoiceCall = Platform.OS === 'ios' && nativeCallAudio ? NativeVoiceCall : BookingVoiceRetry;

export default function Call() {
  const inputFont = useInputFont();
  const { t, T, rtl, lang, locale, pick } = useT();
  const insets = useSafeAreaInsets();
  const session = useAgentSession();
  const lines = useApp((s) => s.lines);
  const plan = useApp((s) => s.plan);
  const { intro, invitation, voice: requestedVoice } = useLocalSearchParams<{ intro?: string; invitation?: string; voice?: string }>();
  const preferred = useApp((s) => s.voice);
  const voice = requestedVoice === 'f' || requestedVoice === 'm' ? requestedVoice : preferred;
  const [sec, setSec] = useState(0);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const startEnded = useRef(session.endedCount);
  const transcript = useRef<ComponentRef<typeof ScrollView>>(null);
  const { height } = useWindowDimensions();
  const agentLine = lines.filter(line => line.who === 'a').at(-1)?.text;
  const patientLine = lines.filter(line => line.who === 'u').at(-1)?.text;
  useEffect(() => { transcript.current?.scrollTo({ y: 0, animated: false }); }, [agentLine, patientLine]);

  useEffect(() => {
    if (session.status !== 'connected') return;
    const i = setInterval(() => setSec((x) => x + 1), 1000);
    return () => clearInterval(i);
  }, [session.status]);

  // When the agent ends the call (or it drops), go back to the app.
  useEffect(() => {
    if (session.endedCount === startEnded.current) return;
    const completed = session.planShown;
    const destination = !completed && intro === '1' && !useApp.getState().welcomed ? '/welcome' : '/home';
    const id = setTimeout(() => router.replace(destination), completed ? 2200 : 900);
    return () => clearTimeout(id);
  }, [session.endedCount, session.planShown, intro]);

  const hang = () => { session.stop(); };
  const send = () => { const v = draft.trim(); if (!v) return; session.send(v); setDraft(''); setTyping(false); };

  const name = t(voice === 'f' ? 'female' : 'male');
  const elapsed = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  const live = session.status === 'connected';
  const status = live ? (session.speaking ? t('rbReply') : session.inputIssue ? t('typeReply') : session.muted ? t('micMuted') : t('yourTurn'))
    : session.status === 'connecting' ? t('connecting') : t('screeningHelper');
  const errors = {
    session: T('تعذّر تجديد جلسة عون. جرّبي إعادة الاتصال.', 'Aoun could not renew your session. Try reconnecting.'),
    microphone: T('اسمحي لعون باستخدام الميكروفون من الإعدادات، ثم أعيدي الاتصال.', 'Allow microphone access for Aoun in Settings, then reconnect.'),
    busy: T('خدمة المواعيد مشغولة. جرّبي بعد دقيقة.', 'The booking service is busy. Try again in a minute.'),
    invitation: T('الدعوة غير متاحة الآن. تلقين آخر التحديثات في رسائل عون.', 'This invitation is unavailable. Check your Aoun inbox for updates.'),
  };
  const error = session.status === 'error' && !session.bookingRetry?.voiceOnly
    ? (session.bookingError ? errors[session.bookingError] : T('تعذّر الاتصال بالصوت. جرّبي مرة ثانية.', 'Voice connection failed. Tap to try again.'))
    : null;
  const slot = session.planShown && plan?.slot;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[s.root, { paddingTop: insets.top }]}>
      <LinearGradient colors={['#184B80', B.bg, '#09274D']} style={StyleSheet.absoluteFill} />
      <StatusBar style="light" />
      <Row style={s.top}>
        <Txt size={15} color={B.secondary} style={{ writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{elapsed}</Txt>
        <Pressable accessibilityRole="button" onPress={hang} hitSlop={8}><Txt size={15} color={B.ink}>{t('end')}</Txt></Pressable>
      </Row>
      <View style={s.brand}>
        <AounLogo background="dark" width={90} />
        {!typing && <Txt size={26} weight="500" color={B.ink} center>{name}</Txt>}
      </View>
      <ScrollView ref={transcript} style={s.flex} contentContainerStyle={s.stage} keyboardShouldPersistTaps="handled">
        {!typing && <View style={{ alignSelf: 'center', marginTop: Math.min(height * 0.055, 48) }}>
          <Orb size={Math.min(180, height * 0.21)} active={live && session.speaking} />
        </View>}
        <View style={s.captions}>
          <Txt size={14} color={B.secondary} center>{status}</Txt>
          {agentLine && captionParts(agentLine).map((part, i) => part.bullet ? (
            <Row key={i} gap={10} style={{ alignItems: 'flex-start' }}>
              <Txt size={18} color={B.accent}>•</Txt><Txt size={19} color={B.ink} style={s.flex}>{part.text}</Txt>
            </Row>
          ) : <Txt key={i} size={21} color={B.ink} center>{part.text}</Txt>)}
          {patientLine && <Txt size={15} color={B.secondary} center>{t('you')} · {patientLine}</Txt>}
        </View>
        {slot && plan && (
          <Card style={s.plan}>
            <Row gap={7}>
              {plan.confirmed && <Icon d={ICON.check} size={16} color={B.accent} />}
              <Txt size={14} weight="500" color={B.accent}>{t(plan.confirmed ? 'confirmed' : 'planTitle')}</Txt>
            </Row>
            <Txt size={20} color={B.ink} weight="500">{when(slot.iso, locale)}</Txt>
            {planRows(plan, t, pick, lang).map((row, i) => (
              <Row key={i}><Icon d={row.icon} size={17} color={B.secondary} /><Txt style={s.flex} color={row.accent ? B.accent : B.ink}>{row.text}</Txt></Row>
            ))}
          </Card>
        )}
      </ScrollView>

      <View style={[s.dock, { paddingBottom: typing ? 8 : Math.max(10, insets.bottom) }]}>
        {session.phoneBookingActive && <Txt size={13} color={B.secondary}>{T('مساعدة المواعيد بصوت الجهاز', 'Booking with the phone’s voice')}</Txt>}
        {session.inputIssue === 'permission' && <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={s.retry}>
          <Txt size={14} color={B.ink} center>{T('للرد بصوتك، فعّلي التعرّف على الكلام في الإعدادات', 'Enable Speech Recognition in Settings to reply by voice')}</Txt>
        </Pressable>}
        {session.inputIssue === 'unavailable' && <Pressable accessibilityRole="button" onPress={() => session.setMuted(false)} style={s.retry}>
          <Txt size={14} color={B.secondary} center>{T('إعادة تشغيل الاستماع', 'Restart listening')}</Txt>
        </Pressable>}
        {session.bookingRetry?.voiceOnly && <Txt size={14} color={B.secondary}>{T('خدمة المواعيد غير متاحة. تقدرين تتكلمين مع المساعدة الصوتية بدون حجز.', 'Booking is unavailable. You can still talk to the voice assistant without making an appointment.')}</Txt>}
        {!!error && <Txt size={14} color={B.error}>{error}</Txt>}
        {session.status === 'error' && (!session.bookingRetry || session.bookingRetry.voiceOnly) &&
          <Pressable accessibilityRole="button" onPress={() => void session.start('booking-call', voice, invitation)} style={s.retry}>
            <Txt color={B.accent} size={15} weight="500" center>{T('إعادة الاتصال بخدمة المواعيد', 'Retry the booking call')}</Txt>
          </Pressable>}
        {session.bookingRetry && <VoiceCall call={session.bookingRetry} showButton={session.status === 'error'} />}
        {typing && <Row>
          <TextInput value={draft} onChangeText={setDraft} onSubmitEditing={send} autoFocus accessibilityLabel={t('typeReply')}
            placeholder={t('typeReply')} placeholderTextColor={B.secondary} returnKeyType="send"
            style={[s.input, inputFont, { textAlign: rtl ? 'right' : 'left', writingDirection: rtl ? 'rtl' : 'ltr' }]} />
          <Pressable disabled={!draft.trim()} accessibilityState={{ disabled: !draft.trim() }} onPress={send} accessibilityRole="button" style={s.reply}>
            <Txt size={15} weight="500" color={draft.trim() ? B.accent : B.secondary}>{t('send')}</Txt>
          </Pressable>
        </Row>}
        <Row style={s.controls}>
          <Pressable onPress={() => setTyping(!typing)} accessibilityRole="button" style={[s.keyboard, { alignItems: rtl ? 'flex-end' : 'flex-start' }]}>
            <Row style={{ justifyContent: 'center' }}><Icon d={typing ? ICON.close : ICON.keyboard} color={B.secondary} size={20} />
              <Txt size={15} color={B.secondary} style={{ flexShrink: 1 }}>{t(typing ? 'cancel' : 'typeReply')}</Txt></Row>
          </Pressable>
          <Pressable onPress={() => session.setMuted(!session.muted)} accessibilityRole="togglebutton"
            accessibilityState={{ checked: session.muted }} accessibilityLabel={t('mute')}>
            <Circle size={48} bg={session.muted ? C.amberBg : 'rgba(255,255,255,0.16)'}><Icon d={session.muted ? ICON.micOff : ICON.mic} color={session.muted ? C.amberInk : B.ink} size={21} /></Circle>
          </Pressable>
          <View style={[s.endControl, { alignItems: rtl ? 'flex-start' : 'flex-end' }]}><Pressable onPress={hang} accessibilityRole="button" accessibilityLabel={t('end')}>
            <Circle size={50} bg="#BC4A3D"><View style={{ transform: [{ rotate: '135deg' }] }}><Icon d={ICON.phone} color={B.ink} size={22} /></View></Circle>
          </Pressable></View>
        </Row>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = themed(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: B.bg },
  flex: { flex: 1 },
  top: { justifyContent: 'space-between', marginHorizontal: 24, paddingVertical: 8 },
  brand: { alignItems: 'center', gap: 6 },
  stage: { flexGrow: 1, paddingHorizontal: 26, paddingBottom: 16, gap: 18 },
  captions: { gap: 10, width: '100%', maxWidth: 530, alignSelf: 'center' },
  plan: { gap: 8, backgroundColor: B.surface, borderColor: B.edge },
  dock: { paddingTop: 6, paddingHorizontal: 18, gap: 6 },
  controls: { justifyContent: 'space-between' },
  keyboard: { flex: 1, alignItems: 'flex-end', minHeight: 48, justifyContent: 'center' },
  endControl: { flex: 1, alignItems: 'flex-start' },
  retry: { minHeight: 44, justifyContent: 'center' },
  reply: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderRadius: R.pill, backgroundColor: B.surface },
  input: { flex: 1, minHeight: 48, borderRadius: R.row, paddingHorizontal: 14, color: B.ink, backgroundColor: B.bg, borderWidth: 1, borderColor: B.edge, fontSize: 16 },
}));
