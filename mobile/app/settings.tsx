import { useState } from 'react';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import Constants from 'expo-constants';
import { scheduleDemoCall } from '../src/notify';
import { Pressable, Switch, View } from 'react-native';
import { Screen } from '../src/ui/Screen';
import { Icon, ICON } from '../src/ui/Icon';
import { Card, Pill, Row, Segments, Txt } from '../src/ui/kit';
import { C, R } from '../src/theme';
import { LANGS, useT, type Lang } from '../src/i18n';
import { useApp, type Voice } from '../src/store';
import { api, refresh } from '../src/api';
import { router } from 'expo-router';
import { CarePermissions } from '../src/ui/CarePermissions';
import { Avatar } from '../src/ui/Avatar';

export default function Settings() {
  const { t, T, pick } = useT();
  const { lang, voice, fontScale, theme, handsFree, onlineWake, set } = useApp();
  const pickLang = (l: Lang) => { set({ lang: l }); api.language(l).catch(() => {}); };
  const me = useApp((st) => st.me);
  const seh = me?.sehhaty;
  const [callNotice, setCallNotice] = useState('');
  const replay = async () => {
    try {
      const scheduled = await scheduleDemoCall(lang);
      setCallNotice(scheduled
        ? T('ارجعي لشاشة الآيفون الرئيسية. بيجيك إشعار رفيدة بعد ١٢ ثانية.', 'Go to the iPhone Home Screen. Rufaydah’s call notification arrives in 12 seconds.')
        : T('فعّلي إشعارات عون في إعدادات الآيفون عشان توصلك المكالمة التجريبية.', 'Allow Aoun notifications in iPhone Settings to receive the demo call.'));
    } catch {
      setCallNotice(T('تعذّر إرسال إشعار المكالمة. جرّبي مرة ثانية.', 'The call notification could not be scheduled. Try again.'));
    }
  };
  return (
    <Screen title={t('settings')}>
      <Card style={{ gap: 10 }}>
        <Row gap={8}><Icon d={ICON.globe} color={C.teal} /><Txt size={16} weight="700">{t('language')}</Txt></Row>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {LANGS.map((l) => {
            const on = l.key === lang;
            return (
              <Pressable key={l.key} onPress={() => pickLang(l.key)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ backgroundColor: on ? C.dark : C.bg, borderRadius: R.pill, paddingVertical: 9, paddingHorizontal: 14 }}>
                <Txt size={15} weight={on ? '700' : '500'} color={on ? C.white : C.ink}>{l.label}</Txt>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <CarePermissions />
      {seh && (
        <Card style={{ gap: 8 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row gap={8}><Icon d={ICON.shield} color={C.teal} /><Txt size={16} weight="700">{t('sehhatyAccount')}</Txt></Row>
            <Pill text={'✓ ' + t('linked')} tone="mint" />
          </Row>
          <Row style={{ justifyContent: 'space-between' }}><Txt size={14} color={C.inkSoft}>{t('idType')}</Txt><Txt size={14} weight="600">{pick(seh as never, 'id_type')} · {seh.id_masked}</Txt></Row>
          <Row style={{ justifyContent: 'space-between' }}><Txt size={14} color={C.inkSoft}>{t('insurance')}</Txt><Txt size={14} weight="600">{seh.insurance ? pick(seh.insurance as never, 'name') : t('noInsurance')}</Txt></Row>
          {seh.insurance && <Txt size={13} color={C.muted}>{t('insClass', { c: seh.insurance.class, p: seh.insurance.copay_pct, cap: seh.insurance.copay_cap })} · {t('validUntil', { d: seh.insurance.valid_until })}</Txt>}
          <Txt size={13} color={C.muted}>{t('sehhatyNote')}</Txt>
        </Card>
      )}
      <Card style={{ gap: 8 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={8} style={{ flex: 1 }}><Icon d={ICON.phone} color={C.teal} />
            <Txt size={16} weight="700" style={{ flex: 1 }}>{T('مكالمات رفيدة', 'Calls from Rufaida')}</Txt></Row>
          <Switch value={me?.calls_ok !== false} trackColor={{ true: C.teal, false: C.line }} thumbColor={C.white} ios_backgroundColor={C.line} {...({ activeThumbColor: C.white } as object)}
            onValueChange={async (v) => { try { await api.calls(v); await refresh(); } catch {} }} />
        </Row>
        <Txt size={13} color={C.muted}>{me?.calls_ok === false
          ? T('المكالمات موقفة. ما راح نتصل عليك، وتقدرين تحجزين من التطبيق وتسألين المساعدة بالكتابة أو الصوت داخل التطبيق.', 'Calls are off. We will not call you; you can book in the app and ask the assistant by text or voice inside the app.')
          : T('رفيدة تتصل عشان ترتّب فحصك وتذكّرك. تقدرين توقفينها متى ما بغيتي.', 'Rufaida calls to arrange your check-up and remind you. You can turn this off any time.')}</Txt>
        {Constants.expoConfig?.extra?.simulatorCall && <>
          <Pressable accessibilityRole="button" onPress={replay} style={{ backgroundColor: C.bg, borderRadius: 16, padding: 12 }}>
            <Txt size={15} weight="600" color={C.teal}>{T('جرّبي مكالمة رفيدة من شاشة الآيفون الرئيسية', 'Try Rufaydah’s call from the iPhone Home Screen')}</Txt>
          </Pressable>
          {!!callNotice && <Txt size={13} color={C.inkSoft}>{callNotice}</Txt>}
        </>}
      </Card>
      <Card style={{ gap: 8 }}>
        <Row>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt size={16} weight="700">{t('hfTitle', { n: t(voice === 'f' ? 'female' : 'male') })}</Txt>
            <Txt size={13} color={C.muted}>{t('hfBody')}</Txt>
          </View>
          <Switch value={handsFree} accessibilityLabel={t('hfTitle', { n: t(voice === 'f' ? 'female' : 'male') })} onValueChange={async (v) => {
            if (!v) return set({ handsFree: false });
            const perm = await requestRecordingPermissionsAsync().catch(() => null);
            set({ handsFree: !!perm?.granted });
          }} />
        </Row>
        {handsFree && <Row>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt size={15} weight="600">{T('النداء الصوتي عبر الإنترنت', 'Online wake listening')}</Txt>
            <Txt size={13} color={C.muted}>{T('إذا تعذّر التعرّف بالجهاز، يرسل عون صوت الميكروفون إلى ElevenLabs لسماع النداء وأوامرك والتطبيق مفتوح.', 'If device recognition is unavailable, Aoun sends microphone audio to ElevenLabs to hear the wake phrase and commands while the app is open.')}</Txt>
          </View>
          <Switch value={onlineWake === 'allowed'} accessibilityLabel={T('النداء الصوتي عبر الإنترنت', 'Online wake listening')}
            onValueChange={on => set({ onlineWake: on ? 'allowed' : 'off' })} />
        </Row>}
      </Card>
      <Card style={{ gap: 10 }}>
        <Row gap={8}><Icon d={ICON.spark} size={18} color={C.mint} /><Txt size={16} weight="700">{t('themeTitle')}</Txt></Row>
        <Segments<'system' | 'light' | 'dark'> value={theme} onChange={(v) => set({ theme: v })}
          items={[{ key: 'system', label: t('themeSystem') }, { key: 'light', label: t('themeLight') }, { key: 'dark', label: t('themeDark') }]} />
      </Card>
      <Card style={{ gap: 10 }}>
        <Row gap={8}><Icon d={ICON.text} color={C.teal} /><Txt size={16} weight="700">{t('textSize')}</Txt></Row>
        <Segments<number> value={fontScale} onChange={(v) => set({ fontScale: v as 0 | 1 | 2 })} items={[{ key: 0, label: t('normalSize') }, { key: 1, label: t('bigger') }, { key: 2, label: t('bigger') + '+' }]} />
      </Card>
      <Card style={{ gap: 10 }}>
        <Row gap={8}><Icon d={ICON.mic} color={C.teal} /><Txt size={16} weight="700">{t('voice')}</Txt></Row>
        <Segments<Voice> value={voice} onChange={(v) => set({ voice: v })} items={[{ key: 'f', label: t('female') }, { key: 'm', label: t('male') }]} />
        <Pressable onPress={() => router.push('/avatar')} accessibilityRole="button" style={{ backgroundColor: C.bg, borderRadius: 16, padding: 10 }}>
          <Row gap={10}><View style={{ width: 40, height: 40, borderRadius: 20, overflow: 'hidden' }}><Avatar size={40} /></View>
            <Txt size={15} weight="600" style={{ flex: 1 }}>{T('خصّصي شكل رفيدة', 'Customize how Rufaida looks')}</Txt></Row>
        </Pressable>
      </Card>
    </Screen>
  );
}
