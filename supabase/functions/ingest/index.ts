// Takes entries from the Action Button Shortcut. Its token can only add to the inbox.
// The app makes the `shortcut` token. An `ingest` token exists only while a test makes one.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { bearer, db, json, sha256Hex } from "../_shared/auth.ts";

const MAX_TEXT = 5000;

// Every token carries the account it files under. One without an owner is refused, so a
// leftover test token can never write into a real diary.
async function tokenOwner(client: SupabaseClient, candidate: string | null) {
  if (!candidate) return null;
  const { data, error } = await client.from("api_tokens")
    .select("user_id, expires_at")
    .in("name", ["shortcut", "ingest"])
    .eq("token_sha256", await sha256Hex(candidate))
    .maybeSingle();
  if (error) throw new Error(`token lookup failed: ${error.message}`);
  if (!data?.user_id || (data.expires_at && new Date(data.expires_at) < new Date())) return null;
  return { userId: data.user_id as string };
}

// The diary day starts at 4 am, not midnight, so a late-night snack counts toward the day
// you're still awake in. The app's `diaryDate` applies the same rule.
const DAY_START_HOUR = 4;

function dayBefore(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

function localParts(tz: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  const calendarDate = `${get("year")}-${get("month")}-${get("day")}`;
  return {
    local_date: Number(get("hour")) < DAY_START_HOUR ? dayBefore(calendarDate) : calendarDate,
    local_time: `${get("hour")}:${get("minute")}:${get("second")}`,
  };
}

Deno.serve(async (req) => {
  // With ?reply=text the Shortcut gets a sentence it can show as a notification.
  const asText = new URL(req.url).searchParams.get("reply") === "text";
  const reply = (status: number, body: Record<string, unknown>, message: string) =>
    asText
      ? new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } })
      : json(status, body);
  const keep = " Your words are on the clipboard.";

  if (req.method !== "POST") return reply(405, { error: "method not allowed" }, "Use POST.");
  const client = db();
  const owner = await tokenOwner(client, bearer(req));
  if (!owner) {
    return reply(401, { error: "unauthorized" }, `Not logged: Morsel didn't accept this Shortcut's token.${keep}`);
  }

  const body = await req.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return reply(400, { error: "text is required" }, "Nothing was heard, so nothing was logged.");
  // Typing the variable's name instead of picking the variable sends the name itself.
  if (/^dictated text$/i.test(text)) {
    return reply(400, { error: "text is the variable name" }, "Not logged: the Shortcut sent the words \"Dictated Text\". In Request Body, the right box needs the blue Dictated Text bubble, not typed words.");
  }
  if (text.length > MAX_TEXT) {
    return reply(413, { error: `text is over ${MAX_TEXT} characters` }, `Not logged: that's too long for one entry.${keep}`);
  }

  const { data: profile, error: profileError } = await client.from("profile")
    .select("user_id, timezone").eq("user_id", owner.userId).maybeSingle();
  if (profileError) return reply(500, { error: profileError.message }, `Not logged: ${profileError.message}.${keep}`);
  if (!profile) {
    return reply(409, { error: "no account for this token" }, `Not logged: Morsel couldn't tell whose entry this is. Make a new token in More.${keep}`);
  }

  // The phone's time zone wins, so logging while travelling lands on the right day.
  let tz: string = body.tz || profile.timezone;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  } catch {
    tz = profile.timezone;
  }

  const { data, error } = await client.from("inputs").insert({
    user_id: profile.user_id,
    raw_text: text,
    source: "shortcut",
    tz,
    ...localParts(tz, new Date()),
  }).select("id, local_date").single();
  if (error) return reply(500, { error: error.message }, `Not logged: ${error.message}.${keep}`);

  return reply(200, { ok: true, id: data.id, local_date: data.local_date }, `Logged: ${text}`);
});
