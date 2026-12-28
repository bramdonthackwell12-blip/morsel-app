// Loads Cronometer history sent by scripts/import-cronometer.mjs. Its token is short-lived and
// names the account to import into. Safe to re-run: each day's row has a fixed ID, a day
// Morsel already has entries for is skipped so nothing is counted twice, and the database
// writes everything in one transaction (public.import_cronometer).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { bearer, db, json, sha256Hex } from "../_shared/auth.ts";
import { entryColumns, type NutrientMap } from "../_shared/nutrition.ts";

type Day = { date: string; foods: number; nutrients: NutrientMap };
type Serving = { date: string; position: number; food_name: string; amount: string | null; category: string | null };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The same day always gets the same ID, so a re-run updates instead of duplicating.
async function dayId(userId: string, date: string): Promise<string> {
  const hex = (await sha256Hex(`cronometer:${userId}:${date}`)).slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  const client = db();

  const token = bearer(req);
  const { data: owner, error: tokenError } = token
    ? await client.from("api_tokens").select("user_id, expires_at")
      .eq("name", "import").eq("token_sha256", await sha256Hex(token)).maybeSingle()
    : { data: null, error: null };
  if (tokenError) return json(500, { error: tokenError.message });
  if (!owner?.user_id || !owner.expires_at || new Date(owner.expires_at) < new Date()) {
    return json(401, { error: "unauthorized" });
  }
  const userId: string = owner.user_id;

  const body = await req.json().catch(() => null);
  const days: Day[] = Array.isArray(body?.days) ? body.days : [];
  // Left out, or null, when there's no servings.csv: the food lists already saved stay.
  const servings: Serving[] | null = Array.isArray(body?.servings) ? body.servings : null;
  if (days.length === 0) return json(400, { error: "days is required" });

  const { data: known, error: knownError } = await client.from("nutrients").select("id");
  if (knownError) return json(500, { error: knownError.message });
  const allowed = new Set((known ?? []).map((n) => String(n.id)));

  for (const day of days) {
    if (!DATE.test(day.date)) return json(400, { error: `bad date ${day.date}` });
    for (const [id, value] of Object.entries(day.nutrients ?? {})) {
      if (!allowed.has(id)) return json(400, { error: `${day.date}: unknown nutrient ${id}` });
      if (value !== null && !(typeof value === "number" && Number.isFinite(value) && value >= 0)) {
        return json(400, { error: `${day.date}: nutrient ${id} must be a number of 0 or more` });
      }
    }
  }

  const rows = await Promise.all(days.map(async (day) => ({
    id: await dayId(userId, day.date),
    name: "Imported day total",
    diary_date: day.date,
    meal: "other",
    // Without servings.csv the count is unknown, so the one already saved stays.
    quantity_text: servings ? `${day.foods} ${day.foods === 1 ? "food" : "foods"}` : null,
    nutrients: day.nutrients,
    ...entryColumns(day.nutrients),
  })));

  // One transaction in the database. A day you've logged in Morsel stays as you logged it, and
  // an imported copy of it isn't deleted either. Food lists are only replaced when sent.
  const { data, error } = await client.rpc("import_cronometer", {
    p_user: userId,
    p_rows: rows,
    p_servings: servings?.map((s) => ({
      diary_date: s.date,
      position: s.position,
      food_name: String(s.food_name),
      amount: s.amount === null ? null : String(s.amount),
      category: s.category === null ? null : String(s.category),
    })) ?? null,
  });
  if (error) return json(500, { error: error.message });
  return json(200, data);
});
