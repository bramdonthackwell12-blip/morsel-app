import { useCallback, useEffect, useRef, useState } from "react";

// Not in TypeScript's DOM types, and Safari only has the webkit name.
interface Recognizer {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((event: { resultIndex: number; results: { isFinal: boolean; 0: { transcript: string } }[] & { length: number } }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function recognizerClass(): (new () => Recognizer) | undefined {
  const scope = window as unknown as Record<string, new () => Recognizer>;
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

// Test A in PLAN.md showed this works from the Home Screen. Where it's missing, the Log sheet
// falls back to the keyboard mic.
export function useSpeech(onFinal: (transcript: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recognizer = useRef<Recognizer | null>(null);
  const callback = useRef(onFinal);
  callback.current = onFinal;

  const start = useCallback(() => {
    const Class = recognizerClass();
    if (!Class) return;
    const instance = new Class();
    instance.continuous = true;
    instance.interimResults = true;
    instance.lang = "en-US";
    instance.onresult = (event) => {
      let pending = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript.trim();
        if (event.results[i].isFinal) callback.current(transcript);
        else pending += `${transcript} `;
      }
      setInterim(pending.trim());
    };
    instance.onerror = (event) => setError(`Voice stopped: ${event.error}. You can still type.`);
    instance.onend = () => {
      setInterim("");
      setListening(false);
    };
    recognizer.current = instance;
    setError(null);
    setListening(true);
    instance.start();
  }, []);

  const stop = useCallback(() => recognizer.current?.stop(), []);

  // Stops and drops anything still on its way, for when what was heard has been saved.
  const abort = useCallback(() => {
    const instance = recognizer.current;
    if (!instance) return;
    instance.onresult = null;
    instance.stop();
  }, []);

  useEffect(() => () => recognizer.current?.stop(), []);

  return { supported: Boolean(recognizerClass()), listening, interim, error, start, stop, abort };
}
