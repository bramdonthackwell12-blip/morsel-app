import { type FormEvent, useState } from "react";
import { api } from "../lib/api";

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.signIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't sign in.");
      setBusy(false);
    }
  }

  const field = "w-full rounded-2xl bg-surface p-3 outline-none ring-1 ring-line focus:ring-2 focus:ring-primary";

  return (
    <main className="safe-top mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
      <h1 className="text-3xl font-bold">Morsel</h1>
      <p className="mt-1 text-muted">Sign in to see your diary.</p>
      <form onSubmit={submit} className="mt-6 space-y-3">
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="Email"
          aria-label="Email"
          className={field}
        />
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Password"
          aria-label="Password"
          className={field}
        />
        {error && <p className="text-sm text-bad">{error}</p>}
        <button type="submit" disabled={busy} className="min-h-12 w-full rounded-2xl bg-action font-semibold text-white disabled:opacity-50">
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
