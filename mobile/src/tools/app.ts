// Client tools that run on the phone. The agent never receives results or personal data from them.
import { requireOptionalNativeModule } from 'expo';
import * as Speech from 'expo-speech';
import { Asset } from 'expo-asset';
import { saudiPrompts } from '../voice/saudiPrompts';
import { normalized } from '../voice/turns';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { useApp } from '../store';
import { langInfo, type Lang } from '../i18n';
import { api } from '../api';
import type { Tool } from './types';
import { linesFor, READ_TOPICS, type Topic } from './readAloud';

const SCREENS: Record<string, string> = {
  home: '/home', notebook: '/notebook', results: '/notebook?seg=results', preferences: '/notebook?seg=prefs',
  family: '/family', settings: '/settings', map: '/map', game: '/game', needle: '/game?mode=calm', walk: '/walk', care: '/care', avatar: '/avatar', plan: '/plan',
  booking: '/booking', record: '/record', medicines: '/meds', messages: '/messages',
  appointments: '/appointments', wellbeing: '/wellbeing', file: '/file', inbox: '/inbox', offers: '/offers', vitals: '/vitals', vaccines: '/vaccines', consult: '/consult', leaves: '/leaves', reports: '/leaves?seg=reports',
};
const LANG_CODES: Lang[] = ['ar', 'en', 'ur', 'hi', 'bn', 'fil', 'id'];

const audioRoute = requireOptionalNativeModule<{ prepareSpeechOutput?: () => Promise<void>; playPrompt?: (uri: string) => Promise<boolean>; stopPrompt?: () => Promise<void> }>('AounCallAudio');

let speechGeneration = 0;

export async function stopPhoneSpeech() {
  speechGeneration++;
  await Promise.all([audioRoute?.stopPrompt?.(), Speech.stop()]);
}

export async function speakOnPhone(text: string, language: string): Promise<void> {
  // A browser's built-in voice is not hers (often a man's): on the web only the agent speaks.
  if (Platform.OS === 'web') return;
  const generation = ++speechGeneration;
  await audioRoute?.prepareSpeechOutput?.();
  if (generation !== speechGeneration) return;
  const clip = language.startsWith('ar') && useApp.getState().voice !== 'm' && saudiPrompts[normalized(text)];
  if (clip && audioRoute?.playPrompt) {
    try {
      const asset = await Asset.fromModule(clip).downloadAsync();
      if (generation !== speechGeneration) return;
      if (asset.localUri && await audioRoute.playPrompt(asset.localUri)) return;
    } catch { /* Device speech can still read the caption if a local asset fails. */ }
    if (generation !== speechGeneration) return;
  }
  return new Promise((resolve, reject) => {
    // An interrupted audio route can lose the completion callback on iOS.
    // Release the listening turn even if the speech engine stops responding.
    const timer = setTimeout(() => {
      void Speech.stop().catch(() => {});
      reject(new Error('Speech playback timed out'));
    }, Math.max(10000, text.length * 180 + 4000));
    const done = () => { clearTimeout(timer); resolve(); };
    const fail = (error: Error) => { clearTimeout(timer); reject(error); };
    try { Speech.speak(text, { language, useApplicationAudioSession: !!audioRoute?.prepareSpeechOutput, onDone: done, onStopped: () => fail(new Error('Speech interrupted')), onError: fail }); }
    catch (error) { clearTimeout(timer); reject(error); }
  });
}

export const appTools: Record<string, Tool> = {
  open_screen: ({ screen }) => {
    const to = SCREENS[String(screen)];
    if (!to) return 'unknown screen';
    router.navigate(to as never);
    return 'opened ' + screen;
  },

  // Build the requested readout locally. The service receives only a completion status.
  read_screen: async ({ what, detail, subject }, ctx) => {
    const topic = (READ_TOPICS as readonly string[]).includes(String(what)) ? (what as Topic) : 'screen';
    const go: Partial<Record<Topic, string>> = { home: '/home', appointments: '/appointments', file: '/file', plan: '/plan', results: '/notebook?seg=results', diagnoses: '/record', record: '/record', messages: '/messages', medicines: '/meds', vitals: '/vitals', vaccines: '/vaccines' };
    if (topic === 'screen' && ctx.currentScreen && ctx.currentScreen() !== useApp.getState().readableScreen) return 'nothing to read';
    if (go[topic]) router.navigate(go[topic] as never);
    const lang = useApp.getState().lang;
    let lines: string[] = [];
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      lines = await Promise.race([linesFor(topic, lang, typeof detail === 'string' ? detail : undefined, typeof subject === 'string' ? subject : undefined), new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('read timeout')), 8000);
      })]);
    } catch { return 'could not load it; the phone may be offline'; }
    finally { clearTimeout(timeout); }
    if (!lines.length) return 'nothing to read';
    if (!ctx.isCurrent()) return 'cancelled';
    // On the web the agent reads it in her own voice (the demo resident is invented).
    if (Platform.OS === 'web') return 'BROWSER VERSION: the phone cannot speak, so read this aloud to her now, in her language, exactly as written (her own data, she asked for it), then offer her doctor for any explanation: ' + lines.join(' • ');
    ctx.setMicMuted(true);
    try {
      for (const line of lines) {
        if (!ctx.isCurrent()) return 'cancelled';
        await speakOnPhone(line, langInfo(lang).speech);
      }
      console.info('[voice] screen readout completed');
      return 'done: the phone read the requested information';
    } finally { if (ctx.isCurrent()) ctx.setMicMuted(false); }

  },

  set_text_size: ({ size }) => {
    const f = useApp.getState().fontScale;
    const next = size === 'bigger' ? Math.min(2, f + 1) : size === 'smaller' ? Math.max(0, f - 1) : 0;
    useApp.getState().set({ fontScale: next as 0 | 1 | 2 });
    return 'done';
  },

  set_app_language: ({ language }) => {
    if (!LANG_CODES.includes(language as Lang)) return 'unsupported';
    useApp.getState().set({ lang: language as Lang });
    api.language(String(language)).catch(() => {});
    return 'done';
  },

  show_on_map: ({ target }) => {
    router.navigate((target === 'walk' ? '/walk' : '/map') as never);
    return 'done';
  },

  // Hands over to the booking call (to change or make an appointment).
  start_call: (_p, ctx) => {
    setTimeout(() => {
      if (!ctx.isCurrent()) return;
      ctx.endSession();
      router.navigate('/incoming');
    }, 1200);
  },
};
