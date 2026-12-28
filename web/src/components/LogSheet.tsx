import { useEffect, useRef, useState } from "react";
import { dayHeading } from "../lib/dates";
import { newInput } from "../lib/outbox";
import { useDraft } from "../lib/useDraft";
import { useSaveInput } from "../lib/useOutbox";
import { useSpeech } from "../lib/useSpeech";
import { useToday } from "../lib/useToday";
import { Choice } from "./Choice";
import { Sheet } from "./Sheet";

// `day` is the past day Today is showing, if it is. The log goes there unless you say otherwise.
export function LogSheet({ day, onClose }: { day: string | null; onClose: () => void }) {
  const today = useToday();
  const [forDay, setForDay] = useState(day);
  // Kept across closes, so tapping outside the sheet doesn't throw away what was said.
  const { draft, update, clear } = useDraft();
  const text = draft.text;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const saveInput = useSaveInput();

  const speech = useSpeech((transcript) => {
    update((current) => ({
      ...current,
      text: current.text ? `${current.text} ${transcript}` : transcript,
      voice: true,
    }));
  });

  useEffect(() => {
    const field = box.current;
    if (!field) return;
    field.focus();
    // A restored draft continues from its end.
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);

  function toggleVoice() {
    if (speech.listening) {
      speech.stop();
      return;
    }
    if (speech.supported) {
      setHint(null);
      speech.start();
      return;
    }
    box.current?.focus();
    setHint("Tap the mic on your keyboard to dictate.");
  }

  async function save() {
    // Words still being heard count too. Then the mic stops, so nothing it hears afterwards
    // lands in the next entry.
    const entry = [text.trim(), speech.listening ? speech.interim.trim() : ""].filter(Boolean).join(" ");
    if (!entry) return;
    const voice = draft.voice || (speech.listening && speech.interim.trim() !== "");
    speech.abort();
    if (entry !== text) update((current) => ({ ...current, text: entry, voice }));
    const input = newInput(entry, voice ? "app_voice" : "app_text", draft.id, { day: forDay });

    setSaving(true);
    setError(null);
    try {
      await saveInput(input);
      clear();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that. Your text is still here.");
      setSaving(false);
    }
  }

  return (
    <Sheet title="Log food" onClose={onClose}>
      {day && (
        <div className="mb-3 flex gap-2" role="group" aria-label="Day">
          <Choice selected={forDay === day} onClick={() => setForDay(day)}>{dayHeading(day, today)}</Choice>
          <Choice selected={forDay === null} onClick={() => setForDay(null)}>Today</Choice>
        </div>
      )}
      <textarea
        ref={box}
        value={text}
        onChange={(event) => {
          const value = event.target.value;
          // An emptied box starts over, so the next entry isn't marked as spoken.
          update((current) => ({ ...current, text: value, voice: value ? current.voice : false }));
        }}
        rows={5}
        maxLength={5000}
        readOnly={saving}
        aria-label="What you ate"
        placeholder="Two eggs and toast with butter, about 8am. Also 160 pounds this morning."
        className="w-full resize-none rounded-2xl bg-surface p-3 leading-snug outline-none ring-1 ring-line focus:ring-2 focus:ring-primary"
      />
      {speech.listening && (
        <p className="mt-2 text-sm text-muted" aria-live="polite">
          {speech.interim || "Listening…"}
        </p>
      )}
      {hint && <p className="mt-2 text-sm text-muted">{hint}</p>}
      {speech.error && <p className="mt-2 text-sm text-bad">{speech.error}</p>}
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          onClick={toggleVoice}
          className={`min-h-12 flex-1 rounded-2xl font-semibold ${speech.listening ? "bg-bad-fill text-white" : "bg-primary-soft text-primary-deep"}`}
        >
          {speech.listening ? "Stop" : "Voice"}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving || !(text.trim() || speech.interim.trim())}
          className="min-h-12 flex-[2] rounded-2xl bg-action font-semibold text-white disabled:opacity-50"
        >
          {saving ? "Saving…" : "Log it"}
        </button>
      </div>
    </Sheet>
  );
}
