// Food database lookups. These run here rather than in the cloud task, so the USDA key
// stays in Supabase and the agent only needs to reach one host.
import { convertUnit, isNutrientId, type NutrientMap } from "./nutrition.ts";

const USDA_BASE = "https://api.nal.usda.gov/fdc/v1";
const OFF_SEARCH = "https://search.openfoodfacts.org/search";
const OFF_PRODUCT = "https://world.openfoodfacts.org/api/v2/product";
const USER_AGENT = "Morsel/0.1 (personal nutrition tracker)";

const GENERIC_TYPES = ["Foundation", "SR Legacy", "Survey (FNDDS)"];

// USDA reports some nutrients under alternate IDs. These fold them into the ones we track.
const USDA_ALIASES: Record<string, string> = {
  "2047": "1008", // Energy, Atwater General
  "2048": "1008", // Energy, Atwater Specific
  "1063": "2000", // Sugars, Total NLEA
  "1190": "1177", // Folate, DFE
};

// Open Food Facts stores every amount per 100 g in grams, except energy. Each row is its
// field, our USDA ID, and the multiplier from grams to our unit.
const G = 1;
const MG = 1000;
const UG = 1_000_000;
type OffField = [field: string, id: string, multiplier: number];

// What a label prints even when it's none, so a 0 here is believed.
const OFF_LABEL_FIELDS: OffField[] = [
  ["energy-kcal", "1008", 1],
  ["proteins", "1003", G],
  ["fat", "1004", G],
  ["carbohydrates", "1005", G],
  ["fiber", "1079", G],
  ["sugars", "2000", G],
  ["added-sugars", "1235", G],
  ["polyols", "1086", G],
  ["starch", "1009", G],
  ["saturated-fat", "1258", G],
  ["monounsaturated-fat", "1292", G],
  ["polyunsaturated-fat", "1293", G],
  ["trans-fat", "1257", G],
  ["cholesterol", "1253", MG],
  ["sodium", "1093", MG],
  ["caffeine", "1057", MG],
  ["alpha-linolenic-acid", "1404", G],
  ["eicosapentaenoic-acid", "1278", G],
  ["docosahexaenoic-acid", "1272", G],
  ["linoleic-acid", "1316", G],
];

// Vitamins and minerals. Contributors sometimes enter 0 for ones the label doesn't list, so a
// 0 here is read as unknown. Where two fields share an ID, the first one listed wins.
const OFF_MICRO_FIELDS: OffField[] = [
  ["calcium", "1087", MG],
  ["iron", "1089", MG],
  ["magnesium", "1090", MG],
  ["phosphorus", "1091", MG],
  ["potassium", "1092", MG],
  ["zinc", "1095", MG],
  ["copper", "1098", MG],
  ["manganese", "1101", MG],
  ["selenium", "1103", UG],
  ["vitamin-a", "1106", UG],
  ["vitamin-c", "1162", MG],
  ["vitamin-d", "1114", UG],
  ["vitamin-e", "1109", MG],
  ["vitamin-k", "1185", UG],
  ["vitamin-b1", "1165", MG],
  ["vitamin-b2", "1166", MG],
  ["vitamin-pp", "1167", MG],
  ["pantothenic-acid", "1170", MG],
  ["vitamin-b6", "1175", MG],
  ["folates", "1177", UG],
  ["vitamin-b9", "1177", UG],
  ["vitamin-b12", "1178", UG],
  ["choline", "1180", MG],
];

const MAX_GRAMS_PER_100G = 100;

export type Candidate = {
  ref: string;
  name: string;
  brand: string | null;
  kind: string;
  per_100g: NutrientMap;
};

export type FoodDetail = Candidate & { portions: { label: string; grams: number }[] };

function usdaKey(): string {
  const key = Deno.env.get("USDA_API_KEY");
  if (!key) throw new Error("USDA_API_KEY is not set");
  return key;
}

// How long to wait before each new try, about 9 seconds in all.
const USDA_WAITS_MS = [400, 1000, 2500, 5000];

// USDA turns down good requests at random, usually with a 400, and the same one works moments
// later. A 404 or a rate limit won't change by asking again, so those fail at once.
export async function retryUsda(send: () => Promise<Response>, waits = USDA_WAITS_MS): Promise<Response> {
  for (let tries = 0; ; tries++) {
    const res = await send();
    if (res.ok) return res;
    // An unread reply holds its connection open.
    await res.body?.cancel();
    const passing = res.status === 400 || res.status >= 500;
    if (!passing || tries >= waits.length) throw new Error(`USDA returned ${res.status}`);
    await new Promise((resolve) => setTimeout(resolve, waits[tries]));
  }
}

async function usdaGet(path: string) {
  const headers = { "X-Api-Key": usdaKey() };
  const res = await retryUsda(() => fetch(`${USDA_BASE}${path}`, { headers }));
  return res.json();
}

// USDA's derivation codes that start this way mean the maker stated the value per 100 g.
const STATED_PER_100G = /^LCG/;

export type UsdaRow = { id: string; amount: number | null | undefined; derivation?: string | null };

export function usdaNutrients(rows: UsdaRow[]): NutrientMap {
  const map: NutrientMap = {};
  const rank: Record<string, number> = {};
  for (const { id, amount, derivation } of rows) {
    // A row without a usable ID or amount is skipped, so it can't be saved under a stray key.
    if (typeof amount !== "number" || !Number.isFinite(amount) || !isNutrientId(id)) continue;
    const target = USDA_ALIASES[id] ?? id;
    // Some branded records list a nutrient several times with different values. A directly
    // reported value beats one folded in from an alternate ID, then a value stated per 100 g
    // beats one worked out from a serving. Between equals, the first row wins.
    const score = (id === target ? 2 : 0) + (STATED_PER_100G.test(derivation ?? "") ? 1 : 0);
    if (rank[target] !== undefined && rank[target] >= score) continue;
    map[target] = amount;
    rank[target] = score;
  }
  return map;
}

export async function searchUsda(query: string, branded: boolean): Promise<Candidate[]> {
  // Each type is searched on its own, so one that keeps failing doesn't sink the rest.
  const types = branded ? ["Branded"] : GENERIC_TYPES;
  const results = await Promise.allSettled(types.map((dataType) => {
    const params = new URLSearchParams({ query, pageSize: branded ? "8" : "4", dataType });
    return usdaGet(`/foods/search?${params}`);
  }));
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed.length === results.length) throw failed[0].reason;
  const foods = results.flatMap((r) => r.status === "fulfilled" ? r.value.foods ?? [] : []);
  // deno-lint-ignore no-explicit-any
  return foods.map((food: any) => ({
    ref: `usda:${food.fdcId}`,
    name: food.description,
    brand: food.brandName ?? food.brandOwner ?? null,
    kind: food.dataType,
    per_100g: usdaNutrients(
      // deno-lint-ignore no-explicit-any
      (food.foodNutrients ?? []).map((n: any) => ({
        id: String(n.nutrientId),
        amount: n.value,
        derivation: n.derivationCode,
      })),
    ),
  }));
}

export async function usdaFood(id: string): Promise<FoodDetail> {
  const food = await usdaGet(`/food/${encodeURIComponent(id)}`);
  // deno-lint-ignore no-explicit-any
  const portions = (food.foodPortions ?? []).map((p: any) => ({
    label: p.portionDescription ??
      [p.amount, p.measureUnit?.name, p.modifier].filter(Boolean).join(" "),
    grams: p.gramWeight,
    // deno-lint-ignore no-explicit-any
  })).filter((p: any) => p.grams > 0 && p.label);

  if (food.servingSize && food.servingSizeUnit?.toLowerCase() === "g") {
    portions.push({ label: "1 serving", grams: food.servingSize });
  }

  return {
    ref: `usda:${id}`,
    name: food.description,
    brand: food.brandName ?? food.brandOwner ?? null,
    kind: food.dataType,
    portions,
    per_100g: usdaNutrients(
      // deno-lint-ignore no-explicit-any
      (food.foodNutrients ?? []).map((n: any) => ({
        id: String(n.nutrient?.id),
        amount: n.amount,
        derivation: n.foodNutrientDerivation?.code,
      })),
    ),
  };
}

// deno-lint-ignore no-explicit-any
export function offNutrients(nutriments: any): NutrientMap {
  const map: NutrientMap = {};
  const read = (fields: OffField[], zeroIsKnown: boolean) => {
    for (const [field, id, multiplier] of fields) {
      const value = nutriments?.[`${field}_100g`];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
      if (value === 0 && !zeroIsKnown) continue;
      // More than 100 g in 100 g is a typing mistake, not a nutrient amount.
      if (field !== "energy-kcal" && value > MAX_GRAMS_PER_100G) continue;
      if (map[id] === undefined) map[id] = convertUnit(value, multiplier);
    }
  };
  read(OFF_LABEL_FIELDS, true);
  read(OFF_MICRO_FIELDS, false);
  return map;
}

// deno-lint-ignore no-explicit-any
function offCandidate(product: any): Candidate {
  const per100g = offNutrients(product.nutriments);
  return {
    ref: `off:${product.code}`,
    name: product.product_name ?? "Unnamed product",
    brand: Array.isArray(product.brands) ? product.brands.join(", ") : product.brands ?? null,
    kind: "Open Food Facts",
    per_100g: per100g,
  };
}

export async function searchOff(query: string): Promise<Candidate[]> {
  const params = new URLSearchParams({
    q: query,
    page_size: "6",
    fields: "code,product_name,brands,nutriments,serving_quantity",
  });
  const res = await fetch(`${OFF_SEARCH}?${params}`, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Open Food Facts returned ${res.status}`);
  const body = await res.json();
  // deno-lint-ignore no-explicit-any
  return (body.hits ?? []).filter((p: any) => p.code && p.product_name).map(offCandidate);
}

export async function offFood(code: string): Promise<FoodDetail> {
  const params = new URLSearchParams({
    fields: "code,product_name,brands,nutriments,serving_quantity",
  });
  const res = await fetch(`${OFF_PRODUCT}/${encodeURIComponent(code)}.json?${params}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`Open Food Facts returned ${res.status}`);
  const { product } = await res.json();
  if (!product) throw new Error(`no Open Food Facts product ${code}`);
  const serving = Number(product.serving_quantity);
  return {
    ...offCandidate(product),
    portions: serving > 0 ? [{ label: "1 serving", grams: serving }] : [],
  };
}
