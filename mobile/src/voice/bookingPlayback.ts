import { normalized, oneDecision } from './turns';

type Reply = { play: (pcm: string) => void; caption: (text: string) => void; speak: (text: string) => void; context: (text: string) => void };

// Voice frames and the transcript can arrive in either order. Match by provider
// event id so an edited question is spoken once and its original audio is skipped.
export function bookingPlayback(out: Reply) {
  const decisions = new Map<number, boolean>();
  const seenText = new Set<number>();
  const pending = new Map<number, { frames: string[]; timer: ReturnType<typeof setTimeout> }>();
  let previous = '';
  let interruptedThrough = -1;
  function flush(id: number, play: boolean) {
    const item = pending.get(id);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(id);
    if (play) item.frames.forEach(out.play);
  }
  return {
    answer() { previous = ''; },
    audio(id: number, pcm: string) {
      if (id <= interruptedThrough) return;
      if (decisions.has(id)) { if (decisions.get(id)) out.play(pcm); return; }
      const item = pending.get(id);
      if (item) { item.frames.push(pcm); return; }
      // Some provider versions emit audio without a matching transcript.
      const timer = setTimeout(() => { decisions.set(id, true); flush(id, true); }, 1800);
      pending.set(id, { frames: [pcm], timer });
    },
    text(id: number, raw: string) {
      if (!raw || id <= interruptedThrough || seenText.has(id)) return;
      seenText.add(id);
      const line = oneDecision(raw);
      const key = normalized(line);
      const duplicate = key === previous;
      const original = !duplicate && line === raw;
      const released = decisions.get(id) === true;
      decisions.set(id, original);
      previous = key;
      if (!duplicate) out.caption(line);
      flush(id, original);
      if (!original && !duplicate) {
        if (!released) out.speak(line);
        out.context('The phone presented only this question. Wait for its answer before continuing: ' + line);
      }
      if (decisions.size > 128) decisions.delete(decisions.keys().next().value!);
    },
    interrupt(id: number) {
      interruptedThrough = Math.max(interruptedThrough, id);
      for (const key of pending.keys()) if (key <= id) flush(key, false);
    },
    close() { for (const item of pending.values()) clearTimeout(item.timer); pending.clear(); },
  };
}
