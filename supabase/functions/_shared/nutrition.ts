// All nutrition arithmetic lives here. Claude picks the food and grams, this does the sums.
// Maps are keyed by USDA nutrient ID. A missing or null value means unknown, never zero.

export type NutrientMap = Record<string, number | null>;

export const ENERGY = "1008";
export const PROTEIN = "1003";
export const FAT = "1004";
export const CARBS = "1005";
export const FIBER = "1079";
export const ALCOHOL = "1018";

// Reports read every key as a nutrient ID, so a stray key such as "sodium" must never be saved.
const NUTRIENT_ID = /^\d{1,9}$/;

export function isNutrientId(id: string): boolean {
  return NUTRIENT_ID.test(id);
}

// What's wrong with a nutrient map that came from outside, in words the agent can act on.
export function nutrientProblems(map: unknown, field = "per_100g"): string[] {
  if (map === null || typeof map !== "object" || Array.isArray(map)) {
    return [`${field} must be an object keyed by nutrient ID`];
  }
  const problems: string[] = [];
  for (const [id, value] of Object.entries(map)) {
    if (!isNutrientId(id)) {
      problems.push(`"${id}" is not a nutrient ID, use USDA numbers such as 1093 for sodium`);
    } else if (value !== null && !(typeof value === "number" && Number.isFinite(value) && value >= 0)) {
      problems.push(`${id} must be a number of 0 or more, or be left out`);
    }
  }
  return problems;
}

const ROUND_TO = 1000;

function round(value: number): number {
  return Math.round(value * ROUND_TO) / ROUND_TO;
}

// Changes a value's unit, such as grams to milligrams, without floating point noise.
export function convertUnit(value: number, multiplier: number): number {
  return round(value * multiplier);
}

export function scaleNutrients(per100g: NutrientMap, grams: number): NutrientMap {
  if (!(grams > 0)) throw new Error(`grams must be positive, got ${grams}`);
  const scaled: NutrientMap = {};
  for (const [id, value] of Object.entries(per100g)) {
    scaled[id] = value === null || value === undefined ? null : round((value * grams) / 100);
  }
  return scaled;
}

// Turns what a menu or label prints for one serving into amounts per 100 g. A restaurant often
// doesn't give the weight. An estimated one still logs one serving at exactly its printed
// numbers, because the weight cancels out.
export function fromServing(perServing: NutrientMap, servingGrams: number): NutrientMap {
  if (!(servingGrams > 0)) throw new Error(`serving grams must be positive, got ${servingGrams}`);
  const per100g: NutrientMap = {};
  for (const [id, value] of Object.entries(perServing)) {
    // Kept to more places than a diary amount, so scaling back up lands on the printed number.
    per100g[id] = value === null || value === undefined ? null : Math.round((value * 1e8) / servingGrams) / 1e6;
  }
  return per100g;
}

// The promoted columns on food_entries, so year-long charts stay fast.
export function entryColumns(nutrients: NutrientMap) {
  return {
    kcal: nutrients[ENERGY] ?? null,
    protein_g: nutrients[PROTEIN] ?? null,
    carbs_g: nutrients[CARBS] ?? null,
    fat_g: nutrients[FAT] ?? null,
    fiber_g: nutrients[FIBER] ?? null,
  };
}

// The vitamins and minerals a similar plain food may lend. Everything a label or menu prints,
// such as fiber, sugars, saturated fat, cholesterol and sodium, stays the food's own or stays
// unknown: borrowed fiber used to lower net carbs on 27 entries without saying so.
export const BORROWABLE = new Set([
  // Minerals, except sodium
  "1087", "1089", "1090", "1091", "1092", "1095", "1098", "1101", "1103",
  // Vitamins
  "1106", "1109", "1114", "1162", "1165", "1166", "1167", "1170", "1175", "1177", "1178",
  "1180", "1185",
]);

// Fills the vitamins and minerals a food is missing from a similar plain food, per 100 g.
// What the food already has always wins, so label and menu numbers are never overwritten.
export function fillMissing(primary: NutrientMap, generic: NutrientMap) {
  const merged: NutrientMap = { ...primary };
  const filled: string[] = [];
  for (const [id, value] of Object.entries(generic)) {
    if (!BORROWABLE.has(id) || typeof value !== "number" || primary[id] != null) continue;
    merged[id] = value;
    filled.push(id);
  }
  return { merged, filled };
}

// Compares stated energy with 4/4/9/7 macro maths. Null means it can't be checked.
export function macroEnergyRatio(per100g: NutrientMap): number | null {
  const kcal = per100g[ENERGY];
  const protein = per100g[PROTEIN];
  const carbs = per100g[CARBS];
  const fat = per100g[FAT];
  if (kcal == null || protein == null || carbs == null || fat == null) return null;

  const fromMacros = 4 * protein + 4 * carbs + 9 * fat + 7 * (per100g[ALCOHOL] ?? 0);
  if (fromMacros < 5 && kcal < 5) return 1;
  // Calories with no protein, carbs or fat behind them can't be right.
  if (fromMacros === 0) return Number.POSITIVE_INFINITY;
  return kcal / fromMacros;
}

const RATIO_TOLERANCE = 0.3;
const MAX_REASONABLE_GRAMS = 3000;

export function reviewReasons(per100g: NutrientMap, grams: number): string[] {
  const reasons: string[] = [];
  const ratio = macroEnergyRatio(per100g);
  if (ratio === Number.POSITIVE_INFINITY) {
    reasons.push("calories but no protein, carbs or fat");
  } else if (ratio !== null && Math.abs(ratio - 1) > RATIO_TOLERANCE) {
    reasons.push(`calories don't match macros (ratio ${ratio.toFixed(2)})`);
  }
  if (grams > MAX_REASONABLE_GRAMS) reasons.push(`unusually large amount (${grams} g)`);
  return reasons;
}
