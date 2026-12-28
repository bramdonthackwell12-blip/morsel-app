import { useCallback, useRef, useState } from "react";

const KEY = "morsel.logDraft";

export interface Draft {
  text: string;
  voice: boolean;
  // Made with the draft and kept until it's saved, so trying a save again reuses it.
  id: string;
}

const empty = (): Draft => ({ text: "", voice: false, id: crypto.randomUUID() });

function read(): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (typeof saved?.text === "string") {
      return { text: saved.text, voice: saved.voice === true, id: typeof saved.id === "string" ? saved.id : crypto.randomUUID() };
    }
  } catch {
    // Private browsing or a damaged value. Start empty.
  }
  return empty();
}

function write(draft: Draft) {
  try {
    if (draft.text) localStorage.setItem(KEY, JSON.stringify(draft));
    else localStorage.removeItem(KEY);
  } catch {
    // The draft still lives in memory while the sheet is open.
  }
}

// What's typed in the Log sheet but not saved yet. It's stored on the phone as it changes, so
// a stray tap outside the sheet, a failed save or iOS closing the app doesn't lose it.
export function useDraft() {
  const [draft, setDraft] = useState(read);
  const current = useRef(draft);

  // Written straight away rather than in an effect, because the sheet closes in the same
  // moment a save clears the draft.
  const update = useCallback((change: (draft: Draft) => Draft) => {
    const next = change(current.current);
    current.current = next;
    write(next);
    setDraft(next);
  }, []);

  const clear = useCallback(() => update(() => empty()), [update]);

  return { draft, update, clear };
}
