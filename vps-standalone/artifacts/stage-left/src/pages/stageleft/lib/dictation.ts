export const SILENCE_GRACE_MS = 5_000;
export const MAX_DICTATION_MS = 5 * 60_000;
export const MAX_EMPTY_RESTARTS = 3;

export interface SpeechResultEvent {
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
export interface SpeechEngine {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
export interface DictationState {
  listening: boolean;
  transcript: string;
  interimTranscript: string;
  error: string | null;
}
interface Clock {
  set: (callback: () => void, delay: number) => unknown;
  clear: (id: unknown) => void;
}
const browserClock: Clock = {
  set: (fn, delay) => setTimeout(fn, delay),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};
export const joinDictation = (...parts: string[]) => parts.map((part) => part.trim()).filter(Boolean).join(' ');

/** Browser-independent lifecycle, allowing deterministic mocked speech/timer tests. */
export function createDictation(
  createEngine: () => SpeechEngine,
  onState: (state: DictationState) => void,
  onComplete: (text: string) => void,
  clock: Clock = browserClock,
) {
  let active = false;
  let disposed = false;
  let engine: SpeechEngine | null = null;
  let base = '';
  let finalText = '';
  let interim = '';
  let speaking = false;
  let emptyRestarts = 0;
  let silenceTimer: unknown;
  let restartTimer: unknown;
  let maximumTimer: unknown;
  let error: string | null = null;

  const fullText = () => joinDictation(base, finalText, interim);
  const emit = () => {
    if (!disposed) onState({
      listening: active, transcript: joinDictation(base, finalText),
      interimTranscript: interim, error,
    });
  };
  const clearTimer = (id: unknown) => { if (id !== undefined) clock.clear(id); };
  const detach = (current: SpeechEngine) => {
    current.onstart = current.onresult = current.onspeechstart = current.onspeechend =
      current.onerror = current.onend = null;
  };
  const finish = (notify: boolean) => {
    const text = fullText();
    const wasActive = active;
    active = false;
    speaking = false;
    clearTimer(silenceTimer); silenceTimer = undefined;
    clearTimer(restartTimer); restartTimer = undefined;
    clearTimer(maximumTimer); maximumTimer = undefined;
    const previous = engine;
    engine = null;
    if (previous) {
      detach(previous);
      try { previous.abort(); } catch { /* Already ended by the browser. */ }
    }
    base = text; finalText = ''; interim = '';
    emit();
    if (notify && wasActive && !disposed) onComplete(text);
    return text;
  };
  const armSilence = (reset = false) => {
    if (reset) { clearTimer(silenceTimer); silenceTimer = undefined; }
    if (active && silenceTimer === undefined) {
      silenceTimer = clock.set(() => { silenceTimer = undefined; finish(true); }, SILENCE_GRACE_MS);
    }
  };
  const launch = () => {
    if (!active || disposed) return;
    try {
      const current = createEngine();
      engine = current;
      current.continuous = true;
      current.interimResults = true;
      current.lang = 'en-US';
      current.maxAlternatives = 1;
      const isCurrent = () => active && !disposed && engine === current;
      current.onstart = () => { if (isCurrent()) armSilence(); };
      current.onspeechstart = () => {
        if (!isCurrent()) return;
        speaking = true;
        clearTimer(silenceTimer); silenceTimer = undefined;
      };
      current.onspeechend = () => {
        if (!isCurrent()) return;
        speaking = false;
        armSilence(true);
      };
      current.onresult = (event) => {
        if (!isCurrent()) return;
        const finals: string[] = [];
        const interims: string[] = [];
        // Results are cumulative within an engine session. Rebuild them instead
        // of appending repeated final events.
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          (result.isFinal ? finals : interims).push(result[0].transcript);
        }
        const nextFinal = joinDictation(...finals);
        const nextInterim = joinDictation(...interims);
        if (nextFinal !== finalText || nextInterim !== interim) emptyRestarts = 0;
        finalText = nextFinal;
        interim = nextInterim;
        if (!speaking) armSilence(true);
        emit();
      };
      current.onerror = (event) => {
        if (!isCurrent()) return;
        // Some browsers report no-speech before onend. Recover only within the
        // same silence deadline; permission/network/audio errors never retry.
        if (event.error === 'no-speech') {
          speaking = false;
          armSilence();
          return;
        }
        error = event.error;
        finish(true);
      };
      current.onend = () => {
        if (!isCurrent()) return;
        base = fullText(); finalText = ''; interim = '';
        speaking = false;
        engine = null;
        detach(current);
        armSilence(); // Never extend an existing deadline just to restart.
        emit();
        if (++emptyRestarts > MAX_EMPTY_RESTARTS) {
          error = 'restart-limit';
          finish(true);
          return;
        }
        restartTimer = clock.set(() => { restartTimer = undefined; launch(); }, 250);
      };
      current.start();
    } catch {
      error = 'start-failed';
      finish(true);
    }
  };
  return {
    start() {
      if (disposed) return;
      finish(false);
      base = ''; finalText = ''; interim = ''; error = null;
      emptyRestarts = 0;
      active = true;
      emit(); // Stop is available even while browser permission is pending.
      maximumTimer = clock.set(() => { error = 'session-limit'; finish(true); }, MAX_DICTATION_MS);
      launch();
    },
    stop: () => finish(true),
    cancel: () => finish(false),
    dispose() { disposed = true; finish(false); },
  };
}
