import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import type { PushState } from "../lib/types";

const DECLINED = "morsel.pushAsk";

function usePush() {
  const { data: state } = useQuery({ queryKey: ["push"], queryFn: api.pushState });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
    }
    await queryClient.invalidateQueries({ queryKey: ["push"] });
    setBusy(false);
  }

  return { state, busy, error, turnOn: () => run(api.turnOnPush), turnOff: () => run(api.turnOffPush) };
}

// Asked once on Today, because it has to start with a tap. Answering either way ends it.
export function NotificationsOffer() {
  const { state, busy, error, turnOn } = usePush();
  const [declined, setDeclined] = useState(() => localStorage.getItem(DECLINED) === "no");
  if (declined || (state !== "off" && !error)) return null;

  return (
    <section aria-label="Notifications" className="rounded-2xl bg-surface p-3 text-sm shadow-sm">
      <p>
        <span className="font-semibold">Catch missed meals?</span>{" "}
        <span className="text-muted">Morsel can ask around 10 pm, only when a day looks short.</span>
      </p>
      {error && <p className="mt-1 text-bad">{error}</p>}
      <div className="mt-3 flex gap-3">
        <button type="button" onClick={turnOn} disabled={busy} className="min-h-11 flex-1 rounded-xl bg-action font-semibold text-white disabled:opacity-50">
          {busy ? "Turning on…" : "Turn on"}
        </button>
        <button
          type="button"
          onClick={() => {
            localStorage.setItem(DECLINED, "no");
            setDeclined(true);
          }}
          className="min-h-11 flex-1 rounded-xl bg-surface-2 font-semibold"
        >
          No thanks
        </button>
      </div>
    </section>
  );
}

const STATE_TEXT: Record<PushState, string> = {
  on: "On. Morsel asks around 10 pm if a day looks like it's missing a meal, tells you if a log is stuck, and sends your weekly review on Mondays. Nothing else.",
  off: "Off. Morsel can ask around 10 pm when a day looks like it's missing a meal, tell you if a log is stuck, and send your weekly review on Mondays. Nothing else.",
  blocked: "Blocked. Turn them on in iPhone Settings, under Notifications, then Morsel.",
  install: "Add Morsel to your Home Screen first. iPhones only allow notifications there.",
  unsupported: "This browser can't show them.",
};

export function NotificationSettings() {
  const { state, busy, error, turnOn, turnOff } = usePush();
  if (!state) return null;

  return (
    <section aria-label="Notifications" className="rounded-3xl bg-surface p-4 shadow-sm">
      <h2 className="font-semibold">Notifications</h2>
      <p className="mt-1 text-sm text-muted">{STATE_TEXT[state]}</p>
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
      {state === "off" && (
        <button type="button" onClick={turnOn} disabled={busy} className="mt-3 min-h-12 w-full rounded-2xl bg-action font-semibold text-white disabled:opacity-50">
          {busy ? "Turning on…" : "Turn on"}
        </button>
      )}
      {state === "on" && (
        <button type="button" onClick={turnOff} disabled={busy} className="mt-2 min-h-11 text-sm font-medium text-primary-deep disabled:opacity-50">
          Turn off
        </button>
      )}
    </section>
  );
}
