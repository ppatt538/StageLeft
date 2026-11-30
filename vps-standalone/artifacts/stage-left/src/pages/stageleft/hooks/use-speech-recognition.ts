import { useState, useRef, useCallback, useEffect } from 'react';
import { createDictation, type DictationState, type SpeechEngine } from '../lib/dictation';

type SpeechConstructor = new () => SpeechEngine;
function speechAPI(): SpeechConstructor | null {
  if (typeof window === 'undefined') return null;
  const browser = window as unknown as { SpeechRecognition?: SpeechConstructor; webkitSpeechRecognition?: SpeechConstructor };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition ?? null;
}

export function useSpeechRecognition(onComplete: (text: string) => void) {
  const [state, setState] = useState<DictationState>({
    listening: false, transcript: '', interimTranscript: '', error: null,
  });
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;
  const controllerRef = useRef<ReturnType<typeof createDictation> | null>(null);
  const supported = !!speechAPI();

  const start = useCallback(() => {
    const API = speechAPI();
    if (!API) return;
    if (!controllerRef.current) {
      controllerRef.current = createDictation(() => new API(), setState,
        (text) => completeRef.current(text));
    }
    controllerRef.current.start();
  }, []);
  const stop = useCallback(() => controllerRef.current?.stop() ?? '', []);
  const cancel = useCallback(() => { controllerRef.current?.cancel(); }, []);

  useEffect(() => () => {
    controllerRef.current?.dispose();
    controllerRef.current = null;
  }, []);

  return { supported, ...state, start, stop, cancel };
}
