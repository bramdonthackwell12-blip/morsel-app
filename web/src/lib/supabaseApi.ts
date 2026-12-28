import { createClient } from "@supabase/supabase-js";
import config from "../../../morsel.config.json";
import { keepPushOn, type PushServer, pushState, turnOffPush, turnOnPush } from "./push";
import type {
  Api,
  Biometric,
  Contributor,
  DayData,
  FoodChoice,
  FoodEntry,
  ImportedServing,
  Input,
  LastRun,
  MealFood,
  NutrientRow,
  NutrientValues,
  RangeRow,
  SavedMeal,
  SavedMealItem,
  WeeklyReview,
} from "./types";

// Both are public by design. Row-level security is what protects the data.
const SUPABASE_URL = config.supabaseUrl;
const SUPABASE_PUBLISHABLE_KEY = config.supabasePublishableKey;

// The library's own name for where it keeps the sign-in. Changing it would sign everyone out.
const SESSION_KEY = `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: SESSION_KEY },
});

// Who's signed in, straight from storage. Asking the library first can take 25 seconds with no
// signal and then come back empty, which left a blank screen and then a sign-in page. A sign-in
// that's really over is taken out of storage, and onAuthChange says so.
function storedEmail(): string | null {
  try {
    const email = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null")?.user?.email;
    return typeof email === "string" ? email : null;
  } catch {
    return null;
  }
}

const INPUT_COLUMNS = "id, raw_text, source, status, local_date, local_time, logged_at, error";
const STUCK_MS = 45 * 60_000;

function unwrap<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data as T;
}

async function changeInput(id: string, change: Record<string, unknown>) {
  const rows = unwrap(await client.from("inputs").update(change).eq("id", id).select("id"));
  if (rows.length === 0) throw new Error("It's already being analyzed, so it can't change now.");
}

// The database's words for a name already in use, or too long, said plainly.
function mealNameError(error: { code?: string; message: string }, name: string): Error {
  if (error.code === "23505") return new Error(`You already have a meal called ${name}.`);
  if (error.code === "23514") return new Error("A name needs 1 to 80 characters.");
  return new Error(error.message);
}

const SOURCE_DETAIL: Record<string, string> = {
  usda: "USDA",
  off: "Open Food Facts",
  web: "Published nutrition",
  estimate: "Claude's estimate",
};

// Each word typed, as a pattern. Characters that mean something in a filter are taken out, as
// a wildcard would match everything.
const likePatterns = (query: string) =>
  query.replace(/[%_*\\,()"]/g, " ").split(/\s+/).filter(Boolean).map((word) => `%${word}%`);

async function notify<T>(op: "key" | "test"): Promise<T> {
  const { data, error } = await client.functions.invoke("notify", { body: { op } });
  if (error) throw new Error(error.message);
  return data;
}

const pushServer: PushServer = {
  key: async () => (await notify<{ key: string }>("key")).key,
  async save(address) {
    const { error } = await client.from("push_subscriptions").upsert(address, { onConflict: "endpoint" });
    if (error) throw new Error(error.message);
  },
  async remove(endpoint) {
    const { error } = await client.from("push_subscriptions").delete().eq("endpoint", endpoint);
    if (error) throw new Error(error.message);
  },
};

export const supabaseApi: Api = {
  async getUserEmail() {
    const stored = storedEmail();
    if (stored) return stored;
    const { data } = await client.auth.getSession();
    return data.session?.user.email ?? null;
  },

  async signIn(email, password) {
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
  },

  async signOut() {
    await client.auth.signOut();
  },

  onAuthChange(callback) {
    const { data } = client.auth.onAuthStateChange(() => callback());
    return () => data.subscription.unsubscribe();
  },

  subscribe(callback) {
    const channel = client
      .channel("diary")
      .on("postgres_changes", { event: "*", schema: "public", table: "inputs" }, callback)
      .on("postgres_changes", { event: "*", schema: "public", table: "food_entries" }, callback)
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_runs" }, callback)
      .subscribe();
    return () => {
      client.removeChannel(channel);
    };
  },

  async day(date): Promise<DayData> {
    const [inputs, foods, exercise, biometrics, notes, status] = await Promise.all([
      client.from("inputs")
        .select(INPUT_COLUMNS)
        .eq("local_date", date)
        .in("status", ["pending", "processing", "failed"])
        .order("logged_at"),
      client.from("food_entries")
        .select("id, input_id, name, diary_date, eaten_at, meal, quantity_text, grams, nutrients, kcal, protein_g, carbs_g, fat_g, fiber_g, source, confidence, assumption, reasoning, saved_meal_id, group_id, group_name, group_servings, micros:foods!food_entries_micros_food_id_fkey(name)")
        .eq("diary_date", date)
        .is("voided_at", null)
        .order("created_at"),
      client.from("exercise_entries")
        .select("id, name, duration_min, kcal_burned, assumption")
        .eq("diary_date", date)
        .is("voided_at", null),
      client.from("biometrics")
        .select("id, diary_date, metric, value, unit")
        .eq("diary_date", date)
        .is("voided_at", null),
      client.from("notes").select("id, body").eq("diary_date", date).is("voided_at", null),
      client.rpc("logged_days", { p_start: date, p_end: date }),
    ]);
    return {
      inputs: unwrap<Input[]>(inputs),
      // Without generated types the client guesses every embed is a list. micros is one food.
      foods: unwrap(foods) as unknown as FoodEntry[],
      exercise: unwrap(exercise),
      biometrics: unwrap(biometrics),
      notes: unwrap(notes),
      finished: unwrap<{ finished: boolean }[]>(status)[0]?.finished ?? false,
    };
  },

  async addInput(input) {
    const { error } = await client.from("inputs").insert(input);
    // Already saved by an earlier try whose answer never arrived.
    if (error && error.code !== "23505") throw new Error(error.message);
  },

  async stuckInputs() {
    const before = new Date(Date.now() - STUCK_MS).toISOString();
    return unwrap<Input[]>(
      await client.from("inputs").select(INPUT_COLUMNS)
        .or(`status.eq.failed,and(status.in.(pending,processing),received_at.lt.${before})`)
        .order("logged_at"),
    );
  },

  // Saving an edit also sends the entry back to wait, which is the only way a failed one can
  // change. Each of these says so when the agent claimed the entry first and nothing changed.
  async updateInputText(id, text) {
    await changeInput(id, { raw_text: text, status: "pending", error: null });
  },

  async cancelInput(id) {
    await changeInput(id, { status: "cancelled" });
  },

  async retryInput(id) {
    await changeInput(id, { status: "pending", error: null });
  },

  // A soft delete, so the row stays for history and the correction log can learn from it.
  async deleteEntry(entry) {
    unwrap(
      await client.from("food_entries")
        .update({ voided_at: new Date().toISOString(), manually_edited: true })
        .eq("id", entry.id),
    );
    unwrap(
      await client.from("corrections").insert({
        entry_id: entry.id,
        field: "deleted",
        old_value: { name: entry.name, grams: entry.grams, kcal: entry.kcal },
      }),
    );
  },

  async editEntryGrams(id, grams) {
    unwrap(await client.rpc("edit_entry_grams", { p_entry: id, p_grams: grams }));
  },

  async setDayFinished(date, finished) {
    const { error } = await client.from("day_status")
      .upsert({ diary_date: date, finished }, { onConflict: "user_id,diary_date" });
    if (error) throw new Error(error.message);
  },

  async importedServings(date) {
    return unwrap<ImportedServing[]>(
      await client.from("imported_servings")
        .select("food_name, amount, category")
        .eq("diary_date", date)
        .order("position"),
    );
  },

  async processNow() {
    const { data, error } = await client.functions.invoke("process-now", { method: "POST" });
    if (error) throw new Error(error.message);
    return data;
  },

  async rangeTotals(start, end, bucket) {
    return unwrap<RangeRow[]>(
      await client.rpc("range_totals", { p_start: start, p_end: end, p_bucket: bucket }),
    );
  },

  async nutrientReport(start, end) {
    return unwrap<NutrientRow[]>(
      await client.rpc("nutrient_report", { p_start: start, p_end: end }),
    );
  },

  async nutrientContributors(id, start, end) {
    return unwrap<Contributor[]>(
      await client.rpc("nutrient_contributors", { p_nutrient: id, p_start: start, p_end: end }),
    );
  },

  async weight(start, end) {
    return unwrap<Biometric[]>(
      await client.from("biometrics")
        .select("id, diary_date, metric, value, unit")
        .eq("metric", "weight")
        .gte("diary_date", start)
        .lte("diary_date", end)
        .is("voided_at", null)
        .order("diary_date"),
    );
  },

  async lastRun() {
    const { data, error } = await client.from("agent_runs")
      .select("status, started_at, finished_at, inputs_done, inputs_failed, summary, error, session_url, last_seen_at")
      .eq("mode", "process-inbox")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data as LastRun | null;
  },

  async weeklyReviews() {
    const rows = unwrap(
      await client.from("insights")
        .select("id, period_start, period_end, headline, body, suggestion, metrics, created_at")
        .order("period_start", { ascending: false })
        .limit(26),
    );
    return rows.map(({ body, metrics, ...row }): WeeklyReview => ({ ...row, points: body.split("\n"), facts: metrics }));
  },

  async createShortcutToken() {
    const { data, error } = await client.functions.invoke("shortcut-token", { method: "POST" });
    if (error) throw new Error(error.message);
    return { token: data.token, url: `${SUPABASE_URL}/functions/v1/ingest?reply=text` };
  },

  pushState,
  async turnOnPush() {
    await turnOnPush(pushServer);
    const result = await notify<{ sent: number; error: string | null }>("test");
    if (result.sent === 0) throw new Error(`They're on, but the test didn't get through: ${result.error}.`);
  },
  turnOffPush: () => turnOffPush(pushServer),
  keepPushOn: () => keepPushOn(pushServer),

  async savedMeals() {
    const meals = unwrap(
      await client.from("saved_meals")
        .select("id, name, saved_meal_items(id, name, grams, quantity_text, per_100g, position, confidence, assumption)")
        .order("name"),
    ) as { id: string; name: string; saved_meal_items: SavedMealItem[] }[];
    return meals.map((meal): SavedMeal => ({
      id: meal.id,
      name: meal.name,
      items: meal.saved_meal_items
        .map((item) => ({ ...item, grams: Number(item.grams) }))
        .sort((a, b) => a.position - b.position),
    }));
  },

  async mealFoods(entryIds) {
    const rows = unwrap(
      await client.from("food_entries")
        .select("id, name, grams, quantity_text, per_100g, food_id, micros_food_id, source, confidence, assumption")
        .in("id", entryIds)
        .is("voided_at", null)
        .not("per_100g", "is", null)
        .gt("grams", 0)
        .order("created_at"),
    ) as (Omit<MealFood, "entry_id">)[];
    return rows.map((row) => ({ ...row, id: crypto.randomUUID(), grams: Number(row.grams), entry_id: row.id }));
  },

  // Every ID is made on the phone, so trying again after a dropped connection finishes the same
  // meal instead of making another.
  async createSavedMeal({ id, name, foods }) {
    const { error } = await client.from("saved_meals").upsert({ id, name }, { onConflict: "id" });
    if (error) throw mealNameError(error, name);
    const { error: foodsError } = await client.from("saved_meal_items").upsert(
      foods.map(({ entry_id: _entry, ...food }, position) => ({ ...food, meal_id: id, position })),
      { onConflict: "id" },
    );
    if (foodsError) {
      // A meal with no foods can't be logged, so it doesn't stay behind.
      await client.from("saved_meals").delete().eq("id", id);
      throw new Error(foodsError.message);
    }
    const entryIds = foods.flatMap((food) => food.entry_id ?? []);
    if (entryIds.length === 0) return;
    unwrap(
      await client.from("food_entries")
        .update({ saved_meal_id: id, group_id: crypto.randomUUID(), group_name: name, group_servings: 1 })
        .in("id", entryIds),
    );
  },

  async renameSavedMeal(id, name) {
    const { error } = await client.from("saved_meals").update({ name: name.trim() }).eq("id", id);
    if (error) throw mealNameError(error, name.trim());
  },

  async deleteSavedMeal(id) {
    unwrap(await client.from("saved_meals").delete().eq("id", id));
  },

  // Your amount replaces the guess at it, as it does for a diary entry.
  async setMealItemGrams(id, grams) {
    const rows = unwrap(
      await client.from("saved_meal_items")
        .update({ grams, quantity_text: `${grams} g`, assumption: null })
        .eq("id", id)
        .select("id, confidence"),
    );
    if (rows.length === 0) throw new Error("That food isn't in this meal any more.");
    if (rows[0].confidence === "low") {
      unwrap(await client.from("saved_meal_items").update({ confidence: "medium" }).eq("id", id));
    }
  },

  async removeMealItem(id) {
    unwrap(await client.from("saved_meal_items").delete().eq("id", id));
  },

  async addMealItem(meal, food, grams) {
    unwrap(
      await client.from("saved_meal_items").insert({
        meal_id: meal.id,
        position: Math.max(-1, ...meal.items.map((item) => item.position)) + 1,
        food_id: food.food_id,
        micros_food_id: food.micros_food_id,
        name: food.name,
        quantity_text: `${grams} g`,
        grams,
        per_100g: food.per_100g,
        source: food.source,
      }),
    );
  },

  // Foods logged before come first, with the amount last logged. Then foods Morsel has
  // looked up, which start at 100 g.
  async searchFoods(query) {
    const words = likePatterns(query);
    if (words.join("").replaceAll("%", "").length < 2) return [];
    // Every word has to match, in any order. For a looked-up food the brand counts too.
    let lookedUp = client.from("foods").select("id, name, brand, source, per_100g");
    for (const word of words) lookedUp = lookedUp.or(`name.ilike.${word},brand.ilike.${word}`);
    const [entries, foods] = await Promise.all([
      client.from("food_entries")
        .select("name, food_id, micros_food_id, source, grams, quantity_text, per_100g")
        .ilikeAllOf("name", words)
        .is("voided_at", null)
        .not("per_100g", "is", null)
        .gt("grams", 0)
        .order("created_at", { ascending: false })
        .limit(40),
      lookedUp.limit(15),
    ]);
    const choices: FoodChoice[] = [];
    const seen = new Set<string>();
    const add = (choice: FoodChoice) => {
      const key = choice.name.toLowerCase();
      if (seen.has(key) || Object.keys(choice.per_100g).length === 0) return;
      seen.add(key);
      choices.push(choice);
    };
    for (const entry of unwrap(entries) as {
      name: string; food_id: string | null; micros_food_id: string | null; source: string;
      grams: number; quantity_text: string | null; per_100g: NutrientValues;
    }[]) {
      add({
        key: `entry:${entry.name}`,
        name: entry.name,
        detail: `Logged before, ${Number(entry.grams).toLocaleString("en-US", { maximumFractionDigits: 1 })} g`,
        food_id: entry.food_id,
        micros_food_id: entry.micros_food_id,
        source: entry.source,
        per_100g: entry.per_100g,
        grams: Number(entry.grams),
        quantity_text: entry.quantity_text,
      });
    }
    for (const food of unwrap(foods) as { id: string; name: string; brand: string | null; source: string; per_100g: NutrientValues }[]) {
      add({
        key: `food:${food.id}`,
        name: food.name,
        detail: food.brand ?? SOURCE_DETAIL[food.source] ?? food.source,
        food_id: food.id,
        micros_food_id: null,
        source: food.source,
        per_100g: food.per_100g,
        grams: null,
        quantity_text: null,
      });
    }
    return choices.slice(0, 15);
  },

  async logSavedMeal(id, date, slot, servings) {
    unwrap(await client.rpc("log_saved_meal", { p_meal: id, p_date: date, p_slot: slot, p_servings: servings }));
  },

  async deleteEntryGroup(groupId) {
    unwrap(await client.rpc("delete_entry_group", { p_group: groupId }));
  },
};
