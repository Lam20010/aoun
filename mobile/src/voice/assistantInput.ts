// The recognizer supplies words. Only an addressed turn may speak or operate the app.
import { langInfo, tx, type Lang } from '../i18n';
import { speakOnPhone } from '../tools/app';
import { type ToolContext, toolsFor } from '../tools';
import { WakeGate } from './turns';

type Options = {
  lang: Lang; male: boolean; explicit: boolean; context: ToolContext;
  show: (text: string) => void; volume: (on: boolean) => void;
  speaking: (on: boolean) => void; listening: (on: boolean) => void; idle?: () => void;
};

export function assistantInput(options: Options) {
  const { lang, male, context, show } = options;
  const gate = new WakeGate(options.explicit);
  const tools = toolsFor(['open_screen', 'read_screen'], context);
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ready = () => {
    clearTimeout(timer);
    gate.arm();
    options.listening(true);
    const idle = () => {
      if (!context.isCurrent()) return;
      if (gate.mayReply()) { timer = setTimeout(idle, 5000); return; }
      options.listening(false);
      options.idle?.();
    };
    timer = setTimeout(idle, 20000);
  };
  const say = async (ar: string, en: string) => {
    if (!context.isCurrent()) return;
    const value = tx(lang, ar, en, male);
    show(value);
    await speakOnPhone(value, langInfo(lang).speech);
  };
  if (options.explicit) ready();
  return {
    allowReply: () => context.isCurrent() && !busy && gate.mayReply(),
    close() { clearTimeout(timer); },
    receive(text: string, typed: boolean) {
      if (!context.isCurrent() || busy) return false;
      const turn = gate.hear(text, typed);
      options.volume(turn.kind === 'agent');
      if (turn.kind === 'ignore') return false;
      ready();
      if (turn.kind === 'agent') return true;
      busy = true;
      context.setMicMuted(true);
      options.speaking(true);
      const handle = async () => {
        if (turn.kind === 'wake' || turn.wake) {
          await say('سم، كيف أقدر أخدمك؟', 'How can I help you?');
          if (turn.kind === 'wake' || !context.isCurrent()) return;
        }
        if (turn.kind === 'read' || turn.read) {
          const topic = turn.kind === 'navigate' ? turn.screen : 'screen';
          const result = await tools.read_screen({ what: topic, detail: turn.kind === 'navigate' ? turn.detail : undefined, ...(turn.kind === 'navigate' && turn.subject ? { subject: turn.subject } : {}) });
          if (result === 'nothing to read' || result?.startsWith('could not load')) {
            await say('ما قدرت أحمّل المعلومات الحين.', "I couldn't load that information.");
          }
        } else {
          await tools.open_screen({ screen: turn.screen });
          show(tx(lang, 'تم فتح الصفحة.', 'Opened the page.', male));
        }
      };
      void handle().catch(() => {
        if (context.isCurrent()) show(tx(lang, 'تعذّر تشغيل الصوت.', 'Audio playback is unavailable.', male));
      }).finally(() => {
        busy = false;
        if (!context.isCurrent()) return;
        context.setMicMuted(false);
        options.speaking(false);
        ready();
      });
      return false;
    },
  };
}
