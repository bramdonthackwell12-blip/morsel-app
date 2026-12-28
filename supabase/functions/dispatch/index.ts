// Starts a cloud task run when Supabase Cron says there's work. Called with a Vault secret.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { json, tokenMatches } from "../_shared/auth.ts";
import { startRun } from "../_shared/run.ts";

const MODES = ["process-inbox", "weekly-review"];

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  if (!await tokenMatches("dispatch", req.headers.get("x-dispatch-secret"))) {
    return json(401, { error: "unauthorized" });
  }

  const { mode } = await req.json().catch(() => ({ mode: null }));
  if (!MODES.includes(mode)) return json(400, { error: "unknown mode" });

  return json(200, await startRun(mode, "cron"));
});
