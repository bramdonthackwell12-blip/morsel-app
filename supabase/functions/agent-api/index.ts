// The only route the cloud agent has into the database. Every operation is listed here,
// so a run can't do anything else, even if it misbehaves.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { bearer, db, json, runIdFromToken } from "../_shared/auth.ts";
import { type FoodDetail, offFood, searchOff, searchUsda, usdaFood } from "../_shared/lookup.ts";
import {
  expandSavedMeal,
  itemGrams,
  itemIds,
  lessSure,
  MealError,
  mealItem,
  mealName,
  type SavedMeal,
} from "../_shared/meals.ts";
import { MemoryError, rememberPhrases } from "../_shared/memory.ts";
import {
  CARBS,
  ENERGY,
  entryColumns,
  FAT,
  fillMissing,
  fromServing,
  type NutrientMap,
  nutrientProblems,
  PROTEIN,
  reviewReasons,
  scaleNutrients,
} from "../_shared/nutrition.ts";
import { type Facts, reviewProblems, type WeekData, weekFacts } from "../_shared/week.ts";

const client = db();
const CLAIM_LIMIT = 20;
// How many of the foods they eat most come with a claim. The rest are found by lookup.
const USUAL_FOODS = 30;
// How many earlier guesses a run looks up again.
const RECHECKS = 3;
// USDA's plain foods carry full vitamin and mineral profiles. Branded ones only carry the label.
const GENERIC_KINDS = ["Foundation", "SR Legacy", "Survey (FNDDS)"];

class BadRequest extends Error {}

function unwrap<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new BadRequest(error.message);
  return data;
}

// deno-lint-ignore no-explicit-any
type Body = Record<string, any>;

// Foods they've logged, with usual amounts, and foods already looked up. See the function's
// own comments in supabase/migrations for how a query matches.
async function knownFoods(userId: string | null, query: string | null, limit: number): Promise<Body> {
  return unwrap(await client.rpc("agent_known_foods", { p_user: userId, p_query: query, p_limit: limit })) as Body;
}

// Keeps the run from being taken for dead. Once a minute is enough, and a run is only live after
// it claims.
async function touch(runId: string) {
  const now = Date.now();
  unwrap(
    await client.from("agent_runs").update({ last_seen_at: new Date(now).toISOString() })
      .eq("id", runId).eq("status", "running").lt("last_seen_at", new Date(now - 60_000).toISOString()),
  );
}

// A run works for whoever's inputs it claimed.
async function runUser(runId: string): Promise<string | null> {
  const row = unwrap(
    await client.from("inputs").select("user_id").eq("claimed_by", runId).limit(1).maybeSingle(),
  ) as { user_id: string } | null;
  return row?.user_id ?? null;
}

async function claim(runId: string, body: Body) {
  const limit = Math.min(Number(body.limit) || CLAIM_LIMIT, CLAIM_LIMIT);
  const inputs = unwrap(
    await client.rpc("agent_claim_inputs", { p_run: runId, p_limit: limit }),
  ) as Body[];
  inputs.sort((a, b) => a.logged_at.localeCompare(b.logged_at));
  if (inputs.length === 0) return { inputs, context: null, recheck: [] };

  const dates = [...new Set(inputs.map((i) => i.local_date))];
  const userId = inputs[0].user_id;
  const [profile, aliases, entries, meals, usual, recheck] = await Promise.all([
    client.from("profile").select("timezone").eq("user_id", userId).maybeSingle(),
    client.from("food_aliases")
      .select("phrase, food_id, entry_id, default_grams, note, foods(name, brand), food_entries(name, voided_at)")
      .eq("user_id", userId),
    client.from("food_entries")
      .select("id, name, diary_date, meal, grams, quantity_text, input_id, group_name")
      .eq("user_id", userId).in("diary_date", dates).is("voided_at", null),
    client.from("saved_meals")
      .select("id, name, saved_meal_items(id, name, grams, quantity_text, position)")
      .eq("user_id", userId).order("name"),
    knownFoods(userId, null, USUAL_FOODS),
    client.rpc("agent_rechecks", { p_user: userId, p_limit: RECHECKS }),
  ]);

  return {
    inputs,
    context: {
      profile: unwrap(profile),
      // An alias for a diary entry that was since deleted no longer means anything.
      aliases: (unwrap(aliases) as Body[])
        .filter((alias) => alias.food_id || !alias.food_entries?.voided_at)
        .map((alias) => ({
          phrase: alias.phrase,
          name: alias.foods?.name ?? alias.food_entries?.name,
          brand: alias.foods?.brand ?? null,
          ...(alias.food_id ? { food_id: alias.food_id } : { same_as: alias.entry_id }),
          default_grams: alias.default_grams,
          note: alias.note,
        })),
      usual_foods: usual.yours,
      existing_entries: unwrap(entries),
      // Their own named meals. Only names and amounts: submit loads the numbers itself.
      saved_meals: (unwrap(meals) as Body[]).map((meal) => ({
        id: meal.id,
        name: meal.name,
        items: (meal.saved_meal_items as Body[])
          .sort((a, b) => a.position - b.position)
          .map(({ id, name, grams, quantity_text }) => ({ id, name, grams, quantity_text })),
      })),
    },
    // Earlier guesses that get one more look, after the inputs are done.
    recheck: unwrap(recheck),
  };
}

async function loadSavedMeal(id: unknown, userId: string): Promise<SavedMeal> {
  if (typeof id !== "string" || !id) throw new BadRequest("a saved meal needs its id from context.saved_meals");
  const meal = unwrap(
    await client.from("saved_meals")
      .select("id, name, saved_meal_items(id, name, grams, quantity_text, per_100g, food_id, micros_food_id, source, position, confidence, assumption)")
      .eq("id", id).eq("user_id", userId).maybeSingle(),
  ) as Body | null;
  if (!meal) throw new BadRequest(`saved meal ${id} not found. Use an id from context.saved_meals`);
  return {
    id: meal.id,
    name: meal.name,
    items: (meal.saved_meal_items as Body[]).map((item) => ({ ...item, grams: Number(item.grams) })) as SavedMeal["items"],
  };
}

// Meal checks throw MealError, which is the agent's mistake to fix, so it becomes a 400.
function mealCheck<T>(check: () => T): T {
  try {
    return check();
  } catch (err) {
    if (err instanceof MealError || err instanceof MemoryError) throw new BadRequest(err.message);
    throw err;
  }
}

async function lookup(runId: string, body: Body) {
  const query = String(body.query ?? "").trim();
  if (!query) throw new BadRequest("query is required");

  const branded = body.kind === "branded";
  const [mine, [usda, off]] = await Promise.all([
    runUser(runId).then((userId) => knownFoods(userId, query, 8)),
    Promise.allSettled([
      searchUsda(query, branded),
      branded ? searchOff(query) : Promise.resolve([]),
    ]),
  ]);

  const summarize = (food: { ref: string; name: string; brand: string | null; kind: string; per_100g: NutrientMap }) => ({
    ref: food.ref,
    name: food.name,
    brand: food.brand,
    kind: food.kind,
    kcal: food.per_100g[ENERGY] ?? null,
    protein_g: food.per_100g[PROTEIN] ?? null,
    carbs_g: food.per_100g[CARBS] ?? null,
    fat_g: food.per_100g[FAT] ?? null,
    // How complete its profile is, so the fuller of two equal matches can be picked.
    nutrients: Object.values(food.per_100g).filter((value) => value != null).length,
  });

  return {
    yours: mine.yours,
    cronometer: mine.cronometer,
    known: mine.known,
    candidates: [
      ...(usda.status === "fulfilled" ? usda.value : []),
      ...(off.status === "fulfilled" ? off.value : []),
    ].map(summarize),
    errors: [usda, off].filter((r) => r.status === "rejected")
      .map((r) => String((r as PromiseRejectedResult).reason?.message ?? r)),
  };
}

// Fetches a food from its database and saves it, so an entry can point at it.
async function loadFood(ref: string): Promise<FoodDetail & { id: string; source: string }> {
  const [source, id] = ref.split(":");
  let detail: FoodDetail;
  if (source === "usda") detail = await usdaFood(id);
  else if (source === "off") detail = await offFood(id);
  else throw new BadRequest("ref must look like usda:123 or off:456");

  const saved = unwrap(
    await client.from("foods").upsert({
      source,
      source_id: id,
      name: detail.name,
      brand: detail.brand,
      per_100g: detail.per_100g,
      portions: detail.portions,
      fetched_at: new Date().toISOString(),
    }, { onConflict: "source,source_id" }).select("id").single(),
  ) as { id: string };
  return { ...detail, id: saved.id, source };
}

// Returns its portions for gram conversion.
async function food(body: Body) {
  const detail = await loadFood(String(body.ref ?? ""));
  return {
    food_id: detail.id,
    name: detail.name,
    brand: detail.brand,
    kind: detail.kind,
    portions: detail.portions,
    per_100g: detail.per_100g,
  };
}

// The plain USDA food that fills in vitamins and minerals for a label- or menu-based food.
async function genericFood(ref: string) {
  const detail = await loadFood(ref);
  if (detail.source !== "usda" || !GENERIC_KINDS.includes(detail.kind)) {
    throw new BadRequest(`micros_from must be a plain USDA food (Foundation, SR Legacy or Survey), not ${detail.kind}`);
  }
  return detail;
}

// Adds borrowed vitamins and minerals to an entry already saved. Its own numbers stay.
async function fillMicros(body: Body) {
  if (!body.entry_id) throw new BadRequest("entry_id is required");
  const entry = unwrap(
    await client.from("food_entries").select("id, grams, per_100g, voided_at")
      .eq("id", body.entry_id).single(),
  ) as { id: string; grams: number | null; per_100g: NutrientMap | null; voided_at: string | null };
  if (entry.voided_at) throw new BadRequest("that entry was deleted");
  if (!entry.per_100g || !(Number(entry.grams) > 0)) {
    throw new BadRequest("that entry has no per-100 g data to fill");
  }

  const generic = await genericFood(String(body.ref ?? ""));
  const { merged, filled } = fillMissing(entry.per_100g, generic.per_100g);
  const nutrients = scaleNutrients(merged, Number(entry.grams));
  unwrap(
    await client.from("food_entries").update({
      per_100g: merged,
      nutrients,
      ...entryColumns(nutrients),
      micros_food_id: generic.id,
    }).eq("id", entry.id),
  );
  return { filled: filled.length, from: generic.name };
}

// Three decimals, like every other saved amount.
const toGrams = (value: number) => Math.round(value * 1000) / 1000;

// The amount eaten: grams, or a serving's weight times how many.
function eatenGrams(item: Body): number {
  const servings = item.servings === undefined || item.servings === null ? 1 : Number(item.servings);
  const grams = item.grams === undefined || item.grams === null
    ? toGrams(Number(item.serving_grams) * servings)
    : Number(item.grams);
  if (!(grams > 0)) {
    throw new BadRequest(`${item.name || "a food"}: needs grams above 0, or serving_grams with servings`);
  }
  return grams;
}

// A food not in the databases: a menu's numbers for one serving, or amounts per 100 g.
function statedFood(item: Body): NutrientMap {
  const label = item.name || "a food";
  if (item.per_serving && item.per_100g) throw new BadRequest(`${label}: give per_serving or per_100g, not both`);
  const field = item.per_serving ? "per_serving" : "per_100g";
  const stated = item[field];
  if (!["web", "estimate"].includes(item.source)) {
    throw new BadRequest("a food without food_id needs source web or estimate");
  }
  const problems = nutrientProblems(stated, field);
  if (problems.length > 0) throw new BadRequest(`${label}: ${problems.join("; ")}`);
  if ([ENERGY, PROTEIN, CARBS, FAT].some((id) => typeof stated[id] !== "number")) {
    throw new BadRequest(`${label}: ${field} needs energy, protein, carbs and fat`);
  }
  if (field === "per_100g") return stated;
  if (!(Number(item.serving_grams) > 0)) {
    throw new BadRequest(`${label}: per_serving needs serving_grams, the weight of one serving. Estimate it if it isn't published`);
  }
  return fromServing(stated, Number(item.serving_grams));
}

// Claude supplies the food and grams. The amounts are calculated here, so they can't drift.
async function buildFoodRow(item: Body, userId: string) {
  const grams = eatenGrams(item);
  let per100g: NutrientMap;
  let source: string;
  let name: string = item.name;
  let foodId: string | null = item.food_id ?? null;
  let microsFoodId: string | null = null;
  let sureness: string = item.confidence ?? "medium";

  if (item.same_as) {
    // The same food as an earlier entry, with exactly its numbers.
    const past = unwrap(
      await client.from("food_entries").select("name, food_id, micros_food_id, source, per_100g, confidence, voided_at")
        .eq("id", item.same_as).eq("user_id", userId).maybeSingle(),
    ) as Body | null;
    if (!past || past.voided_at || Object.keys(past.per_100g ?? {}).length === 0) {
      throw new BadRequest(`${name || "a food"}: same_as must come from context.usual_foods, context.aliases or a lookup's yours`);
    }
    per100g = past.per_100g;
    source = past.source;
    name = name || past.name;
    foodId = past.food_id;
    microsFoodId = past.micros_food_id;
    // Logging a guess again can't make it surer.
    sureness = lessSure(item.confidence ?? past.confidence, past.confidence);
  } else if (item.food_id) {
    const row = unwrap(
      await client.from("foods").select("name, source, per_100g, micro_source").eq("id", item.food_id).single(),
    ) as { name: string; source: string; per_100g: NutrientMap; micro_source: string | null };
    per100g = row.per_100g;
    source = row.source;
    name = name || row.name;
    // A restaurant's saved food names the plain food its vitamins come from.
    if (row.micro_source && !item.micros_from) {
      const plain = unwrap(
        await client.from("foods").select("per_100g").eq("id", row.micro_source).single(),
      ) as { per_100g: NutrientMap };
      per100g = fillMissing(per100g, plain.per_100g).merged;
      microsFoodId = row.micro_source;
    }
  } else if (item.per_100g || item.per_serving) {
    per100g = statedFood(item);
    source = item.source;
  } else {
    throw new BadRequest(`${name}: needs same_as, food_id, per_serving or per_100g`);
  }

  if (!name) throw new BadRequest("every food needs a name");

  // An earlier entry that already borrowed its vitamins keeps them, so it logs the same again.
  if (item.micros_from && !microsFoodId) {
    const generic = await genericFood(String(item.micros_from));
    per100g = fillMissing(per100g, generic.per_100g).merged;
    microsFoodId = generic.id;
  }

  const nutrients = scaleNutrients(per100g, grams);
  const reasons = reviewReasons(per100g, grams);
  // Numbers that fail a check count as a guess, so a later run looks them up again.
  const confidence = reasons.length > 0 ? "low" : sureness;

  return {
    row: {
      food_id: foodId,
      micros_food_id: microsFoodId,
      name,
      diary_date: item.diary_date ?? null,
      eaten_at: item.eaten_at ?? null,
      meal: item.meal ?? null,
      quantity_text: item.quantity_text ?? null,
      grams,
      per_100g: per100g,
      nutrients,
      ...entryColumns(nutrients),
      source,
      confidence,
      assumption: item.assumption ?? null,
      reasoning: [item.reasoning, ...reasons].filter(Boolean).join(". ") || null,
    },
  };
}

const RESULT_LISTS = ["foods", "saved_meals", "exercise", "biometrics", "notes", "void_entry_ids", "remember"];
const MEAL_ACTIONS = ["save_meal", "edit_meal"];

type FoodRow = Awaited<ReturnType<typeof buildFoodRow>>;

// "Chicken bowl for dinner": the saved foods, scaled here, plus any extras said with it.
async function buildMealRows(log: Body, userId: string): Promise<FoodRow[]> {
  const meal = await loadSavedMeal(log.saved_meal_id, userId);
  const groupId = crypto.randomUUID();
  const rows = mealCheck(() => expandSavedMeal(meal, log, groupId));
  const servings = rows[0].row.group_servings;
  const extras: FoodRow[] = await Promise.all((log.add ?? []).map((item: Body) => buildFoodRow(item, userId)));
  for (const extra of extras) {
    Object.assign(extra.row, {
      meal: extra.row.meal ?? log.meal ?? null,
      diary_date: extra.row.diary_date ?? log.diary_date ?? null,
      saved_meal_id: meal.id,
      group_id: groupId,
      group_name: meal.name,
      group_servings: servings,
    });
  }
  return [...rows, ...extras] as FoodRow[];
}

// "Save these as chicken bowl": the foods in this input, chosen by their index in foods,
// or foods already logged, by entry id. Logged foods are grouped under the new meal.
function saveMeal(save: Body, foods: FoodRow[]) {
  const name = mealCheck(() => mealName(save.name));
  const entryIds: unknown[] = save.entry_ids ?? [];
  if (!Array.isArray(entryIds)) throw new BadRequest("save_meal.entry_ids must be a list");
  const indexes: unknown[] = save.foods ?? (entryIds.length > 0 ? [] : foods.map((_, index) => index));
  if (!Array.isArray(indexes)) throw new BadRequest("save_meal.foods must be a list of indexes into foods");
  for (const index of indexes) {
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= foods.length) {
      throw new BadRequest(`save_meal.foods has ${index}, but foods has ${foods.length} items, counted from 0`);
    }
  }
  const chosen = new Set(indexes as number[]);
  if (chosen.size === 0 && entryIds.length === 0) {
    throw new BadRequest("save_meal needs foods from this input or entry_ids of foods already logged");
  }

  const groupId = crypto.randomUUID();
  const log = save.log !== false;
  const items = [...chosen].sort((a, b) => a - b).map((index) => mealItem(foods[index].row));
  for (const index of chosen) {
    Object.assign(foods[index].row, { group_id: groupId, group_name: name, group_servings: 1 });
  }
  return {
    name,
    // "Just save it": the chosen foods go into the meal but not into today's diary.
    kept: log ? foods : foods.filter((_, index) => !chosen.has(index)),
    save: { name, group_id: groupId, items, entry_ids: entryIds },
  };
}

// "Add a tablespoon of olive oil to chicken bowl", "take the cheese out", "rename it".
async function editMeal(edit: Body, userId: string) {
  const meal = await loadSavedMeal(edit.saved_meal_id, userId);
  const remove = mealCheck(() => itemIds(meal, edit.remove, "edit_meal.remove"));
  const grams = mealCheck(() => itemGrams(meal, edit.grams));
  const added: FoodRow[] = await Promise.all((edit.add ?? []).map((item: Body) => buildFoodRow(item, userId)));
  const name = edit.name === undefined || edit.name === null ? null : mealCheck(() => mealName(edit.name));
  if (remove.length + Object.keys(grams).length + added.length === 0 && !name) {
    throw new BadRequest("edit_meal changes nothing. Give it add, remove, grams or name");
  }
  if (meal.items.length - new Set(remove).size + added.length === 0) {
    throw new BadRequest(`that would leave ${meal.name} with no foods. They can delete it in the app instead`);
  }
  return {
    name: name ?? meal.name,
    edit: { id: meal.id, remove, grams, add: added.map((food) => mealItem(food.row)), name },
  };
}

async function submit(runId: string, body: Body) {
  if (!body.input_id) throw new BadRequest("input_id is required");
  // An empty result would mark the input done and leave nothing in the diary, so it vanishes.
  if (
    !RESULT_LISTS.some((key) => Array.isArray(body[key]) && body[key].length > 0) &&
    !MEAL_ACTIONS.some((key) => body[key] && typeof body[key] === "object")
  ) {
    throw new BadRequest(
      "nothing to save. Submit at least one food, saved meal, exercise, weight, note or voided entry. Save text you can't understand as a note, or use fail",
    );
  }

  const { user_id: userId } = unwrap(
    await client.from("inputs").select("user_id").eq("id", body.input_id).single(),
  ) as { user_id: string };

  const said: FoodRow[] = await Promise.all((body.foods ?? []).map((item: Body) => buildFoodRow(item, userId)));
  let foods = said;
  const notes: Body[] = [...(body.notes ?? [])];
  const savedMeal: Body = {};
  let saved: string | null = null;
  let edited: string | null = null;

  if (body.save_meal) {
    const result = saveMeal(body.save_meal, foods);
    foods = result.kept;
    savedMeal.save = result.save;
    saved = result.name;
  }
  if (body.edit_meal) {
    const result = await editMeal(body.edit_meal, userId);
    savedMeal.edit = result.edit;
    edited = result.name;
  }
  const { remember, notes: memoryNotes } = mealCheck(() =>
    rememberPhrases(body.remember, said.map((f) => f.row), new Set(foods.map((f) => f.row)), () => crypto.randomUUID())
  );
  notes.push(...memoryNotes.map((text) => ({ body: text })));
  // A new list, so the foods they said keep the indexes save_meal and remember use.
  foods = [...foods, ...(await Promise.all((body.saved_meals ?? []).map((log: Body) => buildMealRows(log, userId)))).flat()];

  // When nothing lands in the diary, a note is the only sign on Today that it worked.
  if (foods.length === 0) {
    if (saved) notes.push({ body: `Saved ${saved} as a meal.` });
    if (edited) notes.push({ body: `Updated your saved meal ${edited}.` });
  }

  unwrap(
    await client.rpc("agent_apply_result", {
      p_run: runId,
      p_input: body.input_id,
      p_status: "done",
      p_foods: foods.map((f) => f.row),
      p_exercise: body.exercise ?? [],
      p_biometrics: body.biometrics ?? [],
      p_notes: notes,
      p_void_entries: body.void_entry_ids ?? [],
      p_saved_meal: Object.keys(savedMeal).length > 0 ? savedMeal : null,
      p_remember: remember.length > 0 ? remember : null,
    }),
  );
  return { status: "done", foods: foods.length, ...(saved ? { saved_meal: saved } : {}), ...(edited ? { edited_meal: edited } : {}), ...(remember.length > 0 ? { remembered: remember.length } : {}) };
}

// Ends the second look at an earlier guess: a better food replaces it wherever it was used, or
// it stays an estimate for good.
async function settle(runId: string, body: Body) {
  if (!body.entry_id) throw new BadRequest("entry_id is required, from claim's recheck");
  if (!body.food === !body.keep) throw new BadRequest("settle needs food, or keep: true");
  if (body.keep) {
    unwrap(await client.rpc("agent_settle_entry", { p_run: runId, p_entry: body.entry_id, p_food: null }));
    return { kept: true };
  }

  const entry = unwrap(
    await client.from("food_entries").select("user_id, name, grams, micros_food_id").eq("id", body.entry_id).maybeSingle(),
  ) as { user_id: string; name: string; grams: number; micros_food_id: string | null } | null;
  if (!entry) throw new BadRequest(`entry ${body.entry_id} not found. Use an entry_id from claim's recheck`);

  const item: Body = { ...body.food, name: body.food.name ?? entry.name };
  // The amount stays unless the food comes with a count of servings, or new grams.
  if (item.grams == null && item.servings == null) item.grams = Number(entry.grams);
  const { row } = await buildFoodRow(item, entry.user_id);

  // Vitamins already borrowed fill what the new food doesn't list.
  if (!row.micros_food_id && entry.micros_food_id) {
    const generic = unwrap(
      await client.from("foods").select("per_100g").eq("id", entry.micros_food_id).single(),
    ) as { per_100g: NutrientMap };
    const { merged, filled } = fillMissing(row.per_100g, generic.per_100g);
    row.per_100g = merged;
    if (filled.length > 0) row.micros_food_id = entry.micros_food_id;
  }

  const changed = unwrap(
    await client.rpc("agent_settle_entry", {
      p_run: runId,
      p_entry: body.entry_id,
      p_food: {
        name: row.name,
        food_id: row.food_id,
        micros_food_id: row.micros_food_id,
        grams: row.grams,
        per_100g: row.per_100g,
        source: row.source,
        confidence: row.confidence,
        assumption: row.assumption,
        reasoning: row.reasoning,
      },
    }),
  );
  return { changed };
}

// The week this run reviews, with every number already worked out.
async function week(runId: string): Promise<Facts> {
  const { user_id, week_start } = unwrap(await client.rpc("agent_claim_review", { p_run: runId })) as Body;
  const data = unwrap(await client.rpc("agent_week", { p_user: user_id, p_start: week_start })) as WeekData;
  return weekFacts(week_start, data);
}

// The numbers are worked out again and checked against the words, then saved beside them.
async function saveReview(runId: string, body: Body) {
  const facts = await week(runId);
  const problems = reviewProblems(body, facts);
  if (problems.length > 0) throw new BadRequest(problems.join("; "));
  unwrap(
    await client.rpc("agent_save_review", {
      p_run: runId,
      p_headline: body.headline.trim(),
      p_points: body.points.map((point: string) => point.trim()),
      p_suggestion: body.suggestion.trim(),
      p_metrics: facts,
    }),
  );
  return { saved: true };
}

async function fail(runId: string, body: Body) {
  unwrap(
    await client.rpc("agent_fail_input", {
      p_run: runId,
      p_input: body.input_id,
      p_error: String(body.error ?? "unknown error").slice(0, 500),
    }),
  );
  return { recorded: true };
}

async function finish(runId: string, body: Body) {
  unwrap(
    await client.rpc("agent_finish_run", {
      p_run: runId,
      p_failed: body.failed === true,
      p_summary: body.summary ?? null,
    }),
  );
  return { finished: true };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "method not allowed" });

  const runId = await runIdFromToken(bearer(req));
  if (!runId) return json(401, { error: "unauthorized" });

  try {
    const body: Body = await req.json();
    await touch(runId);
    switch (body.op) {
      case "claim":
        return json(200, await claim(runId, body));
      case "lookup":
        return json(200, await lookup(runId, body));
      case "food":
        return json(200, await food(body));
      case "fill_micros":
        return json(200, await fillMicros(body));
      case "submit":
        return json(200, await submit(runId, body));
      case "settle":
        return json(200, await settle(runId, body));
      case "week":
        return json(200, await week(runId));
      case "save_review":
        return json(200, await saveReview(runId, body));
      case "fail":
        return json(200, await fail(runId, body));
      case "finish":
        return json(200, await finish(runId, body));
      default:
        return json(400, { error: `unknown op: ${body.op}` });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json(err instanceof BadRequest ? 400 : 500, { error: message });
  }
});
