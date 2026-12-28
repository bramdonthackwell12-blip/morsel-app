import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { clockTime } from "../lib/format";
import { removeFromOutbox, wasRefused } from "../lib/outbox";
import type { Input, NewInput } from "../lib/types";

const STATUS_TEXT: Record<string, string> = {
  pending: "Waiting to be analyzed",
  processing: "Analyzing now",
  failed: "Couldn't be analyzed",
};

// Still on this phone. With a signal it's gone from here in a second.
export function UnsentCard({ input, online }: { input: NewInput; online: boolean }) {
  const held = !online || wasRefused(input.id);
  return (
    <div className="rounded-2xl bg-primary-soft p-3">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-primary-deep">
        <span>{held ? "Saved on this phone" : "Saving"}</span>
        <span className="font-normal text-muted">{clockTime(input.local_time)}</span>
      </div>
      <p className="mt-1 leading-snug">{input.raw_text}</p>
      {held && (
        <button type="button" onClick={() => removeFromOutbox(input.id)} className="mt-2 min-h-11 text-sm font-medium text-primary-deep">
          Cancel entry
        </button>
      )}
    </div>
  );
}

export function PendingCard({ input }: { input: Input }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(input.raw_text);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const claimed = input.status === "processing";

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
    }
  }

  return (
    <div className="rounded-2xl bg-primary-soft p-3">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-primary-deep">
        <span>{STATUS_TEXT[input.status]}</span>
        <span className="font-normal text-muted">{clockTime(input.local_time)}</span>
      </div>

      {/* Once the agent claims it, an open edit can't be saved, so the box closes. */}
      {editing && !claimed ? (
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={3}
          maxLength={5000}
          aria-label="Edit entry"
          className="mt-2 w-full resize-none rounded-xl bg-surface p-2 leading-snug outline-none ring-1 ring-line"
        />
      ) : (
        <p className="mt-1 leading-snug">{input.raw_text}</p>
      )}

      {input.error && <p className="mt-1 text-sm text-bad">{input.error}</p>}
      {error && <p className="mt-1 text-sm text-bad">{error}</p>}

      {!claimed && (
        <div className="mt-2 flex gap-4 text-sm font-medium text-primary-deep">
          {editing ? (
            <>
              <button
                type="button"
                className="min-h-11"
                onClick={() => run(async () => {
                  await api.updateInputText(input.id, text.trim());
                  setEditing(false);
                })}
              >
                Save
              </button>
              <button type="button" className="min-h-11" onClick={() => setEditing(false)}>
                Keep original
              </button>
            </>
          ) : (
            <>
              <button type="button" className="min-h-11" onClick={() => setEditing(true)}>Edit</button>
              <button type="button" className="min-h-11" onClick={() => run(() => api.cancelInput(input.id))}>
                Cancel entry
              </button>
              {input.status === "failed" && (
                <button type="button" className="min-h-11" onClick={() => run(() => api.retryInput(input.id))}>
                  Try again
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
