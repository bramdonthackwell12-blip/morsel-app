// The app's Process now button. Uses the same guards as Cron, and the fire token
// stays here, so it never reaches the phone.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { bearer, db, json } from "../_shared/auth.ts";
import { startRun } from "../_shared/run.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method not allowed" }, CORS);

  const jwt = bearer(req);
  const { data, error } = jwt ? await db().auth.getUser(jwt) : { data: null, error: true };
  if (error || !data?.user) return json(401, { error: "unauthorized" }, CORS);

  return json(200, await startRun("process-inbox", "manual"), CORS);
});
