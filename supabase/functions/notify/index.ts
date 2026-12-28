// Sends phone notifications. Cron asks it to send what queue_alerts wrote. The app asks it for
// the key it needs to sign up, and for a test once it has.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { bearer, db, json, tokenMatches } from "../_shared/auth.ts";
import { newSigningKey, publicKey, type PushSubscription, sendPush } from "../_shared/webpush.ts";

// Push services want an address for whoever sends. The app's own is enough.
const CONTACT = Deno.env.get("APP_URL") ?? Deno.env.get("SUPABASE_URL")!;
// How long a push service keeps trying a phone that's off. An evening reminder is no use the
// next morning.
const TTL_SECONDS: Record<string, number> = { evening: 2 * 60 * 60, stuck: 12 * 60 * 60, weekly: 12 * 60 * 60, test: 60 };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const client = db();

function unwrap<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

async function signingKey(): Promise<JsonWebKey> {
  const saved = unwrap(await client.rpc("push_key")) as string | null;
  if (saved) return JSON.parse(saved);
  return JSON.parse(unwrap(await client.rpc("push_key", { p_new: JSON.stringify(await newSigningKey()) })) as string);
}

interface Message {
  kind: string;
  title: string;
  body: string;
  url: string;
}

// Sends to every phone they turned on, and forgets the ones that turned it off.
async function deliver(userId: string, { kind, title, body, url }: Message) {
  const phones = unwrap(
    await client.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", userId),
  ) as (PushSubscription & { id: string })[];
  const key = await signingKey();
  const statuses = await Promise.all(phones.map(async (phone) => {
    try {
      const status = await sendPush(phone, { title, body, url, tag: kind }, { key, contact: CONTACT, ttlSeconds: TTL_SECONDS[kind] });
      if (status === 404 || status === 410) await client.from("push_subscriptions").delete().eq("id", phone.id);
      return status;
    } catch {
      return 0;
    }
  }));
  const sent = statuses.filter((status) => status >= 200 && status < 300).length;
  return { sent, error: sent > 0 ? null : phones.length === 0 ? "no phone has notifications on" : `push service said ${statuses.join(", ")}` };
}

async function sendDue() {
  const due = unwrap(
    await client.from("alerts").select("id, user_id, kind, title, body, url, tries")
      .is("sent_at", null).lt("tries", 3).gt("created_at", new Date(Date.now() - 60 * 60_000).toISOString()),
  ) as (Message & { id: string; user_id: string; tries: number })[];
  let sent = 0;
  for (const alert of due) {
    // Counted before it's sent, so a crash can't repeat it for an hour.
    unwrap(await client.from("alerts").update({ tries: alert.tries + 1 }).eq("id", alert.id));
    const result = await deliver(alert.user_id, alert);
    sent += result.sent;
    unwrap(
      await client.from("alerts")
        .update({ error: result.error, sent_at: result.sent > 0 ? new Date().toISOString() : null }).eq("id", alert.id),
    );
  }
  return { due: due.length, sent };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method not allowed" }, CORS);
  const { op } = await req.json().catch(() => ({ op: null }));

  try {
    const secret = req.headers.get("x-dispatch-secret");
    if (secret) {
      if (!await tokenMatches("dispatch", secret)) return json(401, { error: "unauthorized" });
      return op === "send" ? json(200, await sendDue()) : json(400, { error: "unknown op" });
    }

    const jwt = bearer(req);
    const { data, error } = jwt ? await client.auth.getUser(jwt) : { data: null, error: true };
    if (error || !data?.user) return json(401, { error: "unauthorized" }, CORS);
    if (op === "key") return json(200, { key: publicKey(await signingKey()) }, CORS);
    if (op === "test") {
      return json(200, await deliver(data.user.id, {
        kind: "test",
        title: "Notifications are on",
        body: "Morsel will ask here if a day looks like it's missing a meal.",
        url: "/",
      }), CORS);
    }
    return json(400, { error: "unknown op" }, CORS);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return json(500, { error: "couldn't do that" }, CORS);
  }
});
