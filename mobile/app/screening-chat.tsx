import { useState } from 'react';
import { Switch, TextInput } from 'react-native';
import { router } from 'expo-router';
import { api, ApiError, refresh, type CareTurn } from '../src/api';
import { useT, when } from '../src/i18n';
import { useApp } from '../src/store';
import { C } from '../src/theme';
import { Screen } from '../src/ui/Screen';
import { Button, Card, Row, Txt, useInputFont } from '../src/ui/kit';

export default function ScreeningChat() {
  const inputFont = useInputFont();
  const { lang, locale, rtl } = useT();
  const ar = lang === 'ar';
  const caseId = useApp(s => s.me?.case_id);
  const [text, setText] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState<CareTurn>();
  const [notice, setNotice] = useState('');
  const [needsPermission, setNeedsPermission] = useState(false);

  const send = async () => {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true); setTurn(undefined); setNotice(''); setNeedsPermission(false);
    try {
      const id = caseId ?? (await api.me()).case_id;
      if (!id) throw new Error('referral');
      const result = await api.interpretTurn(id, message, remember);
      setTurn(result); setText('');
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setNeedsPermission(true);
        setNotice(ar ? 'يمكنك تفعيل مشاركة نص الرسالة من إعدادات الخصوصية.' : 'You can enable message processing in privacy settings.');
      } else {
        setNotice(ar ? 'تعذّر الرد الآن. تقدرين تختارين موعدك من قائمة المواعيد.' : 'Scheduling chat is unavailable. You can still choose a visit from appointments.');
      }
    } finally { setBusy(false); }
  };
  const choose = async (action: 'callback' | 'decline' | 'confirm', offer?: string) => {
    if (busy) return;
    setBusy(true); setNotice('');
    try {
      if (action === 'confirm' && offer) {
        await api.confirmOffer(offer);
        await refresh(); router.replace('/plan');
      } else if (action !== 'confirm') {
        const id = caseId ?? (await api.me()).case_id;
        if (!id) throw new Error('referral');
        await api.referralDecision(id, action);
        setNotice(action === 'callback' ? (ar ? 'وصل طلبك لفريق الرعاية.' : 'Your callback request is with the care team.')
          : (ar ? 'تم إغلاق طلب الفحص الحالي.' : 'Your current screening referral is closed.'));
        setTurn(undefined);
      }
    } catch { setNotice(ar ? 'تعذّر تأكيد الطلب. حدّثي الخيارات وحاولي مرة ثانية.' : 'Could not confirm. Refresh the options and try again.'); }
    finally { setBusy(false); }
  };
  return <Screen title={ar ? 'ترتيب فحصي مع رفيدة' : 'Plan my screening'}>
    <Card style={{ gap: 12 }}>
      <Txt>{ar ? 'وش يساعدك تحضرين موعد الفحص؟' : 'What would help you attend your screening?'}</Txt>
      <TextInput multiline maxLength={1200} value={text} onChangeText={setText}
        placeholder={ar ? 'مثلاً، أحتاج موعد بعد الدوام وتوصيل' : 'For example, I need an evening visit and a ride'}
        style={[inputFont, { minHeight: 70, backgroundColor: C.bg, borderRadius: 12, padding: 12, textAlign: rtl ? 'right' : 'left', color: C.ink }]} />
      <Row><Txt size={14} style={{ flex: 1 }}>{ar ? 'احفظي تفضيلاتي للمواعيد القادمة' : 'Remember my scheduling preferences'}</Txt>
        <Switch value={remember} onValueChange={setRemember} /></Row>
      <Button title={busy ? '…' : (ar ? 'إرسال' : 'Send')} onPress={() => { void send(); }} />
    </Card>
    {turn?.reasoning_source === 'offline_demo' && <Txt size={13} color={C.inkSoft}>{ar ? 'تجربة محلية دون اتصال بمزوّد الذكاء الاصطناعي' : 'Offline scheduling demo'}</Txt>}
    {turn?.action === 'search_slots' && <Card style={{ gap: 10 }}>
      <Txt weight="700">{turn.options.length ? (ar ? 'اختاري الموعد لتأكيده' : 'Choose an appointment to confirm')
        : (ar ? 'ما فيه موعد يطابق هالتفضيلات.' : 'No available appointment matches these preferences.')}</Txt>
      {turn.options.map(o => <Button key={o.offer_id} tone="ghost" onPress={() => { void choose('confirm', o.offer_id); }}
        title={o.center + ' · ' + when(o.start, locale) + (o.ride ? (ar ? ' · مع توصيل' : ' · with a ride') : '')} />)}
    </Card>}
    {turn?.action === 'offer_callback' && <Button title={ar ? 'أوافق أن يتصل بي فريق الرعاية' : 'Request a care-team callback'} onPress={() => { void choose('callback'); }} />}
    {turn?.action === 'review_refusal' && <Button title={ar ? 'أؤكد إغلاق طلب الفحص الحالي' : 'Confirm closing this referral'} onPress={() => { void choose('decline'); }} />}
    {turn?.action === 'explain_screening' && <Txt>{(ar ? 'الفحص المسجّل لك هو ' : 'Your referred screening is ') + (ar ? turn.screening?.ar : turn.screening?.en)}</Txt>}
    {turn?.action === 'clarify' && <Txt>{ar ? 'تبين نبحث عن موعد، أو تطلبين تواصل من فريق الرعاية؟' : 'Would you like to find a time or hear from the care team?'}</Txt>}
    {!!notice && <Txt>{notice}</Txt>}
    {needsPermission && <Button title={ar ? 'إعدادات الخصوصية' : 'Privacy settings'} onPress={() => router.push('/settings')} />}
    <Button tone="ghost" title={ar ? 'عرض المواعيد' : 'View appointments'} onPress={() => router.push('/appointments')} />
  </Screen>;
}
