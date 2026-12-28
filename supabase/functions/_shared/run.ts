// Starts a cloud task run. The guards live in begin_run, so Cron and the app share them.
// Each run gets its own short-lived token, sent in the fire text, so no long-lived
// secret ever sits in the cloud environment.
import { db, randomToken, sha256Hex } from "./auth.ts";

const ANTHROPIC_VERSION = "2026-10-21";

export type StartResult = { started: boolean; reason?: string; run_id?: string; session_url?: string };

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export async function startRun(mode: string, firedBy: "cron" | "manual"): Promise<StartResult> {
  const fireUrl = Deno.env.get("ROUTINE_FIRE_URL");
  const fireToken = Deno.env.get("ROUTINE_FIRE_TOKEN");
  if (!fireUrl || !fireToken) return { started: false, reason: "fire secrets not set" };
  // Checked before a run exists, and the values are never echoed, because swapped secrets
  // would otherwise print the token in an error.
  if (!isHttpsUrl(fireUrl) || isHttpsUrl(fireToken)) {
    return { started: false, reason: "ROUTINE_FIRE_URL must be the URL and ROUTINE_FIRE_TOKEN the token" };
  }

  const client = db();
  const token = randomToken();
  const { data, error } = await client.rpc("begin_run", {
    p_mode: mode,
    p_fired_by: firedBy,
    p_token_sha256: await sha256Hex(token),
  });
  if (error) throw new Error(`begin_run failed: ${error.message}`);
  if (!data.started) return data;

  const runId: string = data.run_id;
  const fail = async (reason: string): Promise<StartResult> => {
    await client.rpc("record_fire", { p_run: runId, p_session_url: null, p_error: reason });
    return { started: false, reason };
  };

  let res: Response;
  try {
    res = await fetch(fireUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fireToken}`,
        "anthropic-version": ANTHROPIC_VERSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: JSON.stringify({ mode, run_id: runId, token }) }),
    });
  } catch {
    // A thrown error here would otherwise leave the run stuck as starting for 30 minutes.
    return fail("fire request didn't reach the server");
  }

  if (!res.ok) return fail(`fire failed with status ${res.status}`);

  const body = await res.json().catch(() => null);
  const sessionUrl: string | null = body?.claude_code_session_url ?? null;
  await client.rpc("record_fire", { p_run: runId, p_session_url: sessionUrl, p_error: null });
  return { started: true, run_id: runId, session_url: sessionUrl ?? undefined };
}
