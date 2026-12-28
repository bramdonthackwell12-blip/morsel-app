// Logs wait here, on the phone, until the database has them. So a log is never lost to a bad
// signal, and saving one never makes you wait. Each keeps the day and time it was said.
import { deviceTz, diaryDate, localTime } from "./dates";
import type { InputSource, NewInput } from "./types";

const KEY = "morsel.outbox";
const SEND_TIMEOUT_MS = 20_000;
const REFRESH_TIMEOUT_MS = 3_000;

// `day` is a past day being filled in. Its log has no clock time, since the time it's typed says
// nothing about when it was eaten. That's also how Claude knows the day is already chosen.
export function newInput(
  text: string,
  source: InputSource,
  id: string,
  { day = null, now = new Date(), tz = deviceTz() }: { day?: string | null; now?: Date; tz?: string } = {},
): NewInput {
  const today = diaryDate(now, tz);
  const past = day !== null && day < today;
  return {
    id,
    raw_text: text,
    source,
    tz,
    local_date: past ? day : today,
    local_time: past ? null : localTime(now, tz),
    logged_at: now.toISOString(),
  };
}

function read(): NewInput[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item) => typeof item?.id === "string" && typeof item.raw_text === "string") : [];
  } catch {
    return [];
  }
}

// The same list until something changes, which is what useSyncExternalStore needs.
let items: NewInput[] | null = null;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

// Another tab added or sent one.
globalThis.addEventListener?.("storage", (event) => {
  if (event.key !== KEY) return;
  items = null;
  changed();
});

export function waitingToSend(): NewInput[] {
  items ??= read();
  return items;
}

export function onOutboxChange(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

// Throws when the phone won't store it, so the Log sheet can keep the text and say so.
function write(next: NewInput[]) {
  localStorage.setItem(KEY, JSON.stringify(next));
  items = next;
  changed();
}

// Both start from what's stored now, so they never undo what another tab just did.
export function addToOutbox(input: NewInput) {
  write([...read().filter((item) => item.id !== input.id), input]);
}

export function removeFromOutbox(id: string) {
  write(read().filter((item) => item.id !== id));
}

class NoAnswer extends Error {}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new NoAnswer()), ms)),
  ]);
}

const refused = new Set<string>();
// Tried and still here, so its card offers a way to cancel it.
export const wasRefused = (id: string) => refused.has(id);

async function drain(send: (input: NewInput) => Promise<void>, refresh: () => Promise<unknown>) {
  const tried = new Set<string>();
  while (navigator.onLine !== false) {
    const next = waitingToSend().find((item) => !tried.has(item.id));
    if (!next) return;
    tried.add(next.id);
    try {
      await within(send(next), SEND_TIMEOUT_MS);
    } catch (error) {
      refused.add(next.id);
      items = [...waitingToSend()];
      changed();
      // With no answer the rest would only wait too. A refusal is about this one, so the rest go on.
      if (error instanceof NoAnswer) return;
      continue;
    }
    await within(refresh(), REFRESH_TIMEOUT_MS).catch(() => {});
    refused.delete(next.id);
    removeFromOutbox(next.id);
  }
}

let sending: Promise<void> | null = null;

// Sends what's waiting, oldest first. One that fails stays until the next try, and doesn't hold up
// the ones after it. Sending the same one twice is safe, because its ID was made with it. `refresh` runs
// before it leaves the list, so its card never blinks out before the saved one appears.
export function sendOutbox(send: (input: NewInput) => Promise<void>, refresh: () => Promise<unknown>): Promise<void> {
  sending ??= drain(send, refresh).finally(() => {
    sending = null;
  });
  return sending;
}
