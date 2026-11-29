import { useEffect, useState } from 'react';
import { Platform, Switch } from 'react-native';
import Constants from 'expo-constants';
import { AndroidImportance, getExpoPushTokenAsync, setNotificationChannelAsync } from 'expo-notifications';
import { api, type IntelligencePermissions, type SavedPrefs } from '../api';
import { useT } from '../i18n';
import { askPermission } from '../notify';
import { useApp } from '../store';
import { C } from '../theme';
import { Button, Card, Row, Txt } from './kit';

export function CarePermissions() {
  const { lang } = useT();
  const ar = lang === 'ar';
  const calls = useApp(s => s.me?.calls_ok);
  const [perms, setPerms] = useState<IntelligencePermissions>();
  const [device, setDevice] = useState<{available: boolean; registered: boolean}>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState<SavedPrefs>();
  useEffect(() => {
    let active = true;
    Promise.all([api.intelligencePermissions(), api.callDevice()]).then(([privacy, state]) => {
      if (active) { setPerms(privacy); setDevice(state); }
    }).catch(() => { if (active) setError(true); });
    api.savedPrefs().then((m) => { if (active) setSaved(m); }).catch(() => {});
    return () => { active = false; };
  }, [calls]);
  const labels: Record<keyof IntelligencePermissions, string> = {
    allow_model: ar ? 'إرسال نص رسالتي لمزوّد الذكاء الاصطناعي لاقتراح الخطوة التالية' : 'Send my message to the AI provider for scheduling help',
    allow_learning: ar ? 'استخدام نتائج مواعيدي القادمة لتحسين الاقتراحات' : 'Use attendance at future visits to improve suggestions',
    allow_history: ar ? 'استخدام سجلي الصحي عند ترتيب أولوية التواصل' : 'Use my health history to prioritize outreach',
  };
  const save = async (key: keyof IntelligencePermissions, value: boolean) => {
    if (!perms || busy) return;
    setBusy(true); setError(false);
    try { setPerms(await api.savePermissions({ ...perms, [key]: value })); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  // What the behavioral agent keeps, in plain words, and a way to erase it.
  const BAR: Record<string, [string, string]> = { work_hours: ['وقت الدوام', 'work hours'], transport: ['ما عندك مشوار', 'no ride'], far: ['المركز بعيد', 'too far'],
    fear: ['التوتر من الفحص', 'worry about the check'], no_need: ['ما تحسين بحاجة', 'not feeling the need'], other: ['سبب آخر', 'another reason'], none: ['بدون سبب', 'no reason'] };
  const savedText = saved?.saved ? [
    (ar ? 'السبب: ' : 'Reason: ') + (ar ? BAR[saved.barrier]?.[0] : BAR[saved.barrier]?.[1]),
    saved.evening && (ar ? 'بعد الدوام' : 'after work'), saved.ride && (ar ? 'توصيل' : 'a ride'), saved.step_free && (ar ? 'بدون درج' : 'step-free'),
  ].filter(Boolean).join(' · ') : '';
  const forget = async () => {
    if (busy) return;
    setBusy(true); setError(false);
    try {
      await api.forgetPrefs();
      setSaved({ saved: false });
      setPerms(await api.intelligencePermissions());
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  const alerts = async (on: boolean) => {
    if (!device || busy) return;
    setBusy(true); setError(false);
    try {
      if (on) {
        if (Platform.OS === 'android') await setNotificationChannelAsync('aoun-calls', {
          name: ar ? 'مكالمات عون' : 'Aoun calls', importance: AndroidImportance.HIGH,
        });
        if (!await askPermission()) throw new Error('permission');
        const token = await getExpoPushTokenAsync({ projectId });
        await api.registerDevice(token.data);
      } else { await api.removeDevice(); }
      setDevice({ ...device, registered: on });
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <Card style={{ gap: 12 }}>
    <Txt size={16} weight="700">{ar ? 'خصوصية الفحص والتواصل' : 'Screening and contact preferences'}</Txt>
    {(Object.keys(labels) as (keyof IntelligencePermissions)[]).map(key =>
      <Row key={key}><Txt style={{ flex: 1 }}>{labels[key]}</Txt>
        <Switch accessibilityLabel={labels[key]} disabled={!perms || busy} value={perms?.[key] ?? false}
          onValueChange={value => { void save(key, value); }} /></Row>)}
    {device?.available && projectId && calls && <Row>
      <Txt style={{ flex: 1 }}>{ar ? 'استقبال مكالمة عون عبر إشعار على هذا الجهاز' : 'Receive incoming Aoun calls by notification on this device'}</Txt>
      <Switch accessibilityLabel={ar ? 'إشعار المكالمة' : 'Incoming call notification'} disabled={busy} value={device.registered}
        onValueChange={value => { void alerts(value); }} /></Row>}
    <Txt size={15} weight="700" style={{ marginTop: 4 }}>{ar ? 'تفضيلات مواعيدك المحفوظة' : 'Your saved visit preferences'}</Txt>
    <Txt size={14} color={C.inkSoft}>{saved?.saved ? savedText : (ar ? 'ما فيه تفضيلات محفوظة. تنحفظ فقط إذا فعّلتِ «احفظي تفضيلاتي».' : 'Nothing saved. Preferences are kept only if you switch on "Remember my preferences".')}</Txt>
    {saved?.saved && <Button tone="ghost" title={ar ? 'امسحي تفضيلاتي وأوقفي التعلّم' : 'Erase my preferences and stop learning'} onPress={() => { void forget(); }} disabled={busy} />}
    {error && <Txt size={13} color={C.inkSoft}>{ar ? 'تعذّر تحديث الإعداد. تأكدي من الاتصال وصلاحيات الإشعارات.' : 'Could not update the setting. Check the connection and notification permissions.'}</Txt>}
  </Card>;
}
