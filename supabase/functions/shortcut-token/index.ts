// Makes the Action Button Shortcut's token from the signed-in app, so the token is created on
// the phone that needs it. Making a new one turns the old one off.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { bearer, db, json, randomToken, sha256Hex } from "../_shared/auth.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method not allowed" }, CORS);

  const client = db();
  const jwt = bearer(req);
  const { data, error } = jwt ? await client.auth.getUser(jwt) : { data: null, error: true };
  if (error || !data?.user) return json(401, { error: "unauthorized" }, CORS);

  const token = randomToken();
  const { error: saveError } = await client.from("api_tokens").upsert({
    name: "shortcut",
    token_sha256: await sha256Hex(token),
    created_at: new Date().toISOString(),
    expires_at: null,
    user_id: data.user.id,
  });
  if (saveError) return json(500, { error: saveError.message }, CORS);

  return json(200, { token }, CORS);
});
