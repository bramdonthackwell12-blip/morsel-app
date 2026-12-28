import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { NotificationSettings } from "../components/Notifications";
import { SavedMeals } from "../components/SavedMeals";
import { api } from "../lib/api";
import { timeAgo } from "../lib/format";
import { notStarted } from "../lib/runs";
import type { ShortcutSetup } from "../lib/types";

const STATUS_LABEL: Record<string, string> = {
  starting: "Starting",
  running: "Running",
  done: "Finished",
  failed: "Failed",
  stale: "Didn't finish",
};

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mt-2 flex gap-2">
      <input
        readOnly
        value={value}
        aria-label={label}
        onFocus={(event) => event.target.select()}
        className="min-h-11 min-w-0 flex-1 rounded-xl bg-surface-2 px-3 font-mono text-base outline-none"
      />
      <button
        type="button"
        onClick={copy}
        className="min-h-11 shrink-0 rounded-xl bg-primary-soft px-4 font-semibold text-primary-deep"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function ActionButton() {
  const [setup, setSetup] = useState<ShortcutSetup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      setSetup(await api.createShortcutToken());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make a token.");
    }
    setBusy(false);
  }

  return (
    <section className="rounded-3xl bg-surface p-4 shadow-sm">
      <h2 className="font-semibold">Action Button</h2>
      <p className="mt-1 text-sm text-muted">
        Log by voice without opening Morsel. Set this up on your iPhone.
      </p>
      {!setup ? (
        <>
          <button
            type="button"
            onClick={create}
            disabled={busy}
            className="mt-3 min-h-12 w-full rounded-2xl bg-action font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Making…" : "Make Shortcut token"}
          </button>
          <p className="mt-2 text-xs text-muted">Making a new token turns the old one off.</p>
          {error && <p className="mt-2 text-sm text-bad">{error}</p>}
        </>
      ) : (
        <>
          <ol className="mt-3 list-decimal space-y-4 pl-5 text-sm">
            <li>
              In Shortcuts, open your dictation shortcut. <b>Dictate Text</b> should be the only action in it.
            </li>
            <li>
              Add <b>Copy to Clipboard</b>. If there's no signal, your words are still there to paste.
            </li>
            <li>
              Add <b>Get Contents of URL</b>. Shortcuts puts <b>Dictated Text</b> in its URL on its
              own, so delete that first. Then paste this as the whole URL:
              <CopyField label="Shortcut URL" value={setup.url} />
            </li>
            <li>
              Tap the arrow on that action and set <b>Method</b> to <b>POST</b>. Under <b>Headers</b>,
              tap <b>Add new header</b>. Type <code>Authorization</code> in the left box, then paste
              this into the right box:
              <CopyField label="Authorization header" value={`Bearer ${setup.token}`} />
            </li>
            <li>
              Under <b>Request Body</b>, choose <b>JSON</b>, tap <b>Add new field</b> and pick{" "}
              <b>Text</b>. Type <code>text</code> in the left box. Tap the right box and pick{" "}
              <b>Dictated Text</b> from the bar above the keyboard. It turns into a blue bubble.
              Typing the words "Dictated Text" won't work.
            </li>
            <li>
              Add <b>Show Notification</b> and set its text to <b>Contents of URL</b>.
            </li>
          </ol>
          <p className="mt-3 text-xs text-muted">
            This token is only shown once. If you lose it, make a new one.
          </p>
        </>
      )}
    </section>
  );
}

export function More({ email }: { email: string }) {
  const { data: run } = useQuery({ queryKey: ["lastRun"], queryFn: api.lastRun });

  return (
    <div className="space-y-4 pt-3">
      <h1 className="text-center text-lg font-semibold">More</h1>

      <SavedMeals />

      <NotificationSettings />

      <section className="rounded-3xl bg-surface p-4 shadow-sm">
        <h2 className="font-semibold">Processing</h2>
        {run ? (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Last run</dt>
            <dd className="text-right">{STATUS_LABEL[run.status] ?? run.status}, {timeAgo(run.started_at)}</dd>
            <dt className="text-muted">Entries done</dt>
            <dd className="numeric text-right">{run.inputs_done}</dd>
            {run.inputs_failed > 0 && (
              <>
                <dt className="text-muted">Entries failed</dt>
                <dd className="numeric text-right">{run.inputs_failed}</dd>
              </>
            )}
            {run.summary && <dd className="col-span-2 text-muted">{run.summary}</dd>}
            {run.error && <dd className="col-span-2 text-bad">{run.error.startsWith("fire ") ? notStarted(run.error) : run.error}</dd>}
          </dl>
        ) : (
          <p className="mt-1 text-sm text-muted">No runs yet.</p>
        )}
        {run?.session_url && (
          <a href={run.session_url} className="mt-2 inline-block min-h-11 py-2 text-sm font-medium text-primary-deep">
            Open this run
          </a>
        )}
      </section>

      <ActionButton />

      <section className="rounded-3xl bg-surface p-4 shadow-sm">
        <h2 className="font-semibold">Account</h2>
        <p className="mt-1 text-sm text-muted">{email}</p>
        <button type="button" onClick={() => api.signOut()} className="mt-2 min-h-11 text-sm font-medium text-primary-deep">
          Sign out
        </button>
      </section>
    </div>
  );
}
