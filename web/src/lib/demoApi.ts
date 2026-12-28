// In-memory stand-in for local design work and browser tests: npm run demo.
// It's only imported in demo mode, so none of this reaches the published app.
import { addDays, bucketStart, diaryDate } from "./dates";
import { chance, demoDay, MORE_NUTRIENTS } from "./demoLive";
import { type ReadFood, readMeal } from "./demoReader";
import type {
  Api,
  Biometric,
  DayData,
  FoodChoice,
  FoodEntry,
  ImportedServing,
  Input,
  Meal,
  MealFood,
  NutrientRow,
  NutrientValues,
  PushState,
  RangeRow,
  SavedMeal,
  WeeklyReview,
} from "./types";

const today = diaryDate();

const CATALOG: [string, Meal, string, number, number, number, number, number, string, "high" | "medium" | "low", string | null][] = [
  ["Scrambled eggs", "breakfast", "2 eggs", 100, 149, 10, 1.6, 11, "usda", "high", null],
  ["Sourdough toast", "breakfast", "1 slice", 50, 137, 5.5, 26, 0.9, "usda", "medium", "1 slice is about 50 g"],
  ["Chicken burrito bowl", "lunch", "1 bowl", 450, 665, 41, 62, 26, "web", "medium", "Used the brand's published nutrition"],
  ["Greek yogurt", "snack", "1 cup", 245, 146, 20, 9, 3.8, "off", "high", null],
  ["Salmon with rice", "dinner", "about 1 plate", 400, 610, 38, 52, 25, "estimate", "low", "Assumed a 150 g fillet and 1 cup of rice"],
];

// /?demo=stuck shows Claude not answering, with a log held up since yesterday.
const stuck = new URLSearchParams(location.search).get("demo") === "stuck";
// /?demo=live is the one to try: a meal you log is read a few seconds later, like the real thing. The
// published demo always works this way.
const live = !stuck && (import.meta.env.PROD || new URLSearchParams(location.search).get("demo") === "live");

// The live demo promises that nothing is saved, so what it would keep on the phone, such as a meal
// that's half typed, stays in memory and goes when the page closes.
if (live) {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith("morsel.")) localStorage.removeItem(key);
  } catch {
    // Storage is turned off, so there's nothing to clear.
  }
  const memory = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
    },
  });
}
let push: PushState = live ? "on" : "off";
const listeners = new Set<() => void>();
const notes: { date: string; note: DayData["notes"][number] }[] = [];

const deleted = new Set<string>();
const KCAL_TARGET = 2200;
// Days counted or left out by hand. Otherwise, like the database's logged_days, a day is finished
// once it's over with at least 60% of the calorie target logged.
const dayMarks = new Map<string, boolean>();
const isFinished = (date: string) =>
  dayMarks.get(date) ?? (date < today && totals(entriesFor(date)).kcal >= 0.6 * KCAL_TARGET);
const editedGrams = new Map<string, number>();
// Entries that became part of a saved meal, by ID.
const grouped = new Map<string, Pick<FoodEntry, "saved_meal_id" | "group_id" | "group_name" | "group_servings">>();

// Two saved meals, made up like everything else here.
const FOODS: Record<string, NutrientValues> = {
  chicken: { 1008: 165, 1003: 31, 1005: 0, 1004: 3.6, 1093: 74 },
  brownRice: { 1008: 123, 1003: 2.7, 1005: 25.6, 1004: 1, 1079: 1.6 },
  blackBeans: { 1008: 132, 1003: 8.9, 1005: 23.7, 1004: 0.5, 1079: 8.7 },
  cheddar: { 1008: 403, 1003: 23, 1005: 3, 1004: 33, 1087: 710 },
  potatoes: { 1008: 149, 1003: 2.8, 1005: 23, 1004: 5.4, 1079: 2.2 },
  hummus: { 1008: 166, 1003: 7.9, 1005: 14.3, 1004: 9.6, 1079: 6 },
  yogurt: { 1008: 59, 1003: 10, 1005: 3.6, 1004: 0.4 },
};

// Two weekly reviews, as Claude writes them from the server's numbers.
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const demoReview = (weeksAgo: number, review: Pick<WeeklyReview, "headline" | "points" | "suggestion">, leftOut: number[], averages: [number, number][]): WeeklyReview => {
  const start = addDays(bucketStart("week", today), -7 * weeksAgo);
  return {
    id: `review-${weeksAgo}`,
    period_start: start,
    period_end: addDays(start, 6),
    ...review,
    facts: {
      finished_days: 7 - leftOut.length,
      days: DAY_NAMES.map((name, index) => ({ day: `${name}, ${addDays(start, index)}`, calories: 2000, counted: !leftOut.includes(index) })),
      compared_with: { finished_days: 13, days_left_out: 9 },
      averages: (["Calories", "Protein", "Net carbs", "Fat"] as const).map((name, index) => ({
        name, unit: index ? "g" : "kcal", average: averages[index][0], target: [2200, 150, 200, 78][index], usual: averages[index][1],
      })),
    },
    created_at: new Date(Date.now() - (weeksAgo - 1) * 7 * 86_400_000 - 1000).toISOString(),
  };
};
const reviews: WeeklyReview[] = [
  demoReview(1, {
    headline: "Sodium averaged 3,420 mg a day, 149% of the limit",
    points: [
      "The chicken burrito bowl gave 31% of the week's sodium, more than anything else you logged.",
      "Fiber averaged 16 g a day, 57% of the goal. Sourdough toast and the burrito bowl gave most of it.",
      "Protein was a good one: 146 g a day, 97% of your target.",
    ],
    suggestion: "Next time you get the burrito bowl, ask for half the cheese and extra beans. That's less salt and more fiber in the same lunch.",
  }, [3, 5, 6], [[2040, 1890], [146, 131], [188, 194], [81, 74]]),
  demoReview(2, {
    headline: "Protein averaged 151 g a day, right on target",
    points: ["Greek yogurt gave 22% of the week's protein.", "Calories averaged 1,980, against a target of 2,200."],
    suggestion: "Keep the Greek yogurt as your snack. It does a lot for how small it is.",
  }, [6], [[1980, 1910], [151, 128], [176, 190], [72, 75]]),
];

let nextId = 1;
const newId = (prefix: string) => `${prefix}-${nextId++}`;

const savedMeals: SavedMeal[] = [
  {
    id: "meal-chicken-bowl",
    name: "Chicken bowl",
    items: [
      { id: "item-1", name: "Chicken breast", grams: 200, quantity_text: "200 g", per_100g: FOODS.chicken, position: 0, confidence: "high", assumption: null },
      { id: "item-2", name: "Brown rice", grams: 250, quantity_text: "1 package", per_100g: FOODS.brownRice, position: 1, confidence: "low", assumption: "one 250 g pouch" },
      { id: "item-3", name: "Black beans", grams: 90, quantity_text: "half a cup", per_100g: FOODS.blackBeans, position: 2, confidence: "medium", assumption: "half a cup is about 90 g" },
      { id: "item-4", name: "Cheddar", grams: 28, quantity_text: "1 serving", per_100g: FOODS.cheddar, position: 3, confidence: "high", assumption: null },
    ],
  },
  {
    id: "meal-protein-plate",
    name: "Protein plate",
    items: [
      { id: "item-5", name: "Grilled chicken", grams: 150, quantity_text: "1 side", per_100g: FOODS.chicken, position: 0, confidence: "high", assumption: null },
      { id: "item-6", name: "Roasted potatoes", grams: 170, quantity_text: "1 side", per_100g: FOODS.potatoes, position: 1, confidence: "high", assumption: null },
      { id: "item-7", name: "Hummus", grams: 60, quantity_text: "4 tbsp", per_100g: FOODS.hummus, position: 2, confidence: "high", assumption: null },
    ],
  },
];

const DEMO_CHOICES: FoodChoice[] = [
  ["Greek yogurt", "Logged before, 245 g", FOODS.yogurt, 245],
  ["Hummus", "Logged before, 60 g", FOODS.hummus, 60],
  ["Chicken breast, grilled", "USDA", FOODS.chicken, null],
].map(([name, detail, per_100g, grams]) => ({
  key: `demo:${name}`,
  name: name as string,
  detail: detail as string,
  food_id: null,
  micros_food_id: null,
  source: "usda",
  per_100g: per_100g as NutrientValues,
  grams: grams as number | null,
  quantity_text: null,
}));

// Entries logged from a saved meal, by day. Scaled like log_saved_meal.
const loggedEntries: FoodEntry[] = [];

function findMeal(id: string): SavedMeal {
  const meal = savedMeals.find((item) => item.id === id);
  if (!meal) throw new Error("saved meal not found");
  return meal;
}

// Mirrors edit_entry_grams. Demo entries have no per-100 g snapshot, so it scales proportionally.
function applyEdit(original: FoodEntry): FoodEntry {
  const entry = { ...original, ...grouped.get(original.id) };
  const grams = editedGrams.get(entry.id);
  if (!grams || !entry.grams) return entry;
  const factor = grams / entry.grams;
  const scale = (value: number | null) => (value == null ? null : Math.round(value * factor * 10) / 10);
  return {
    ...entry,
    grams,
    quantity_text: `${grams} g`,
    assumption: null,
    confidence: entry.confidence === "low" ? "medium" : entry.confidence,
    nutrients: Object.fromEntries(
      Object.entries(entry.nutrients).map(([id, value]) => [id, value == null ? null : value * factor]),
    ),
    kcal: scale(entry.kcal),
    protein_g: scale(entry.protein_g),
    carbs_g: scale(entry.carbs_g),
    fat_g: scale(entry.fat_g),
    fiber_g: scale(entry.fiber_g),
  };
}

// Yesterday stands in for a day of imported history: one row of totals plus a food list.
const IMPORTED_DAY = addDays(today, -1);
const IMPORTED_FOODS: ImportedServing[] = [
  { food_name: "Lentil soup", amount: "1.50 cups", category: "Meals, Entrees, and Sidedishes" },
  { food_name: "Brown rice", amount: "1.00 cup", category: "Cereal Grains and Pasta" },
  { food_name: "Greek yogurt", amount: "170 g", category: "Dairy and Egg Products" },
];

function importedEntry(date: string): FoodEntry[] {
  if (date !== IMPORTED_DAY) return [];
  return [{
    id: `${date}-import`,
    input_id: null,
    name: "Imported day total",
    diary_date: date,
    eaten_at: null,
    meal: "other",
    quantity_text: `${IMPORTED_FOODS.length} foods`,
    grams: null,
    nutrients: { 1008: 1480, 1003: 92, 1005: 150, 1079: 9, 9001: 138, 1004: 52, 1087: 410 },
    kcal: 1480,
    protein_g: 92,
    carbs_g: 150,
    fat_g: 52,
    fiber_g: 9,
    source: "import",
    confidence: "high",
    assumption: null,
    reasoning: null,
  }];
}

function toEntry(food: ReadFood, where: Pick<FoodEntry, "id" | "input_id" | "diary_date" | "meal">): FoodEntry {
  return {
    ...where,
    name: food.name,
    eaten_at: null,
    quantity_text: food.quantity,
    grams: food.grams,
    nutrients: food.nutrients,
    kcal: food.nutrients[1008] ?? null,
    protein_g: food.nutrients[1003] ?? null,
    carbs_g: food.nutrients[1005] ?? null,
    fat_g: food.nutrients[1004] ?? null,
    fiber_g: food.nutrients[1079] ?? null,
    source: food.source,
    confidence: food.assumption ? "medium" : "high",
    assumption: food.assumption,
    reasoning: null,
  };
}

function entriesFor(date: string): FoodEntry[] {
  const logged = loggedEntries.filter((entry) => entry.diary_date === date && !deleted.has(entry.id));
  if (live) {
    return [...demoDay(date, today).flatMap(({ meal, foods }) => foods.map((food) => ({ food, meal })))
      .map(({ food, meal }, index) => toEntry(food, { id: `${date}-${index}`, input_id: null, diary_date: date, meal })), ...logged]
      .filter((entry) => !deleted.has(entry.id)).map(applyEdit);
  }
  const seed = Number(date.replaceAll("-", "")) % 7;
  if (seed === 3) return [...importedEntry(date), ...logged].map(applyEdit);
  const eaten = 3 + (seed % 3);
  return [...importedEntry(date), ...CATALOG.slice(0, eaten).map((row, index): FoodEntry => {
    const [name, meal, quantity, grams, kcal, protein, carbs, fat, source, confidence, assumption] = row;
    const scale = 1 + ((seed + index) % 3) * 0.08;
    return {
      id: `${date}-${index}`,
      input_id: null,
      name,
      diary_date: date,
      eaten_at: null,
      meal,
      quantity_text: quantity,
      grams,
      nutrients: {
        1008: kcal * scale,
        1003: protein * scale,
        1005: carbs * scale,
        1004: fat * scale,
        1079: index === 3 ? null : 2.4,
        1087: 120,
        1089: index % 2 ? null : 2.1,
        1162: null,
      },
      kcal: Math.round(kcal * scale),
      protein_g: Math.round(protein * scale * 10) / 10,
      carbs_g: Math.round(carbs * scale * 10) / 10,
      fat_g: Math.round(fat * scale * 10) / 10,
      fiber_g: index === 3 ? null : 2.4,
      source,
      confidence,
      assumption,
      reasoning: null,
      micros: source === "web" ? { name: "Burrito bowl, chicken" } : null,
    };
  }), ...logged].filter((entry) => !deleted.has(entry.id)).map(applyEdit);
}

const pending: Input[] = live ? [] : [
  {
    id: "demo-1",
    raw_text: "had a protein shake after the gym, the usual one",
    source: "app_voice",
    status: "pending",
    local_date: today,
    local_time: "14:12:00",
    logged_at: new Date().toISOString(),
    error: null,
  },
];

if (stuck) {
  pending.push({
    id: "demo-stuck",
    raw_text: "a bowl of chili with crackers",
    source: "shortcut",
    status: "pending",
    local_date: addDays(today, -1),
    local_time: "19:40:00",
    logged_at: new Date(Date.now() - 15 * 3_600_000).toISOString(),
    error: null,
  });
}

// Matches the reports: an imported day's own net carbs wins, otherwise carbs minus fiber,
// sugar alcohols and allulose, each counted as none when unknown.
function amount(entry: FoodEntry, id: number): number | null | undefined {
  if (id !== 9001) return entry.nutrients[id];
  if (entry.nutrients[9001] != null) return entry.nutrients[9001];
  const carbs = entry.nutrients[1005];
  if (carbs == null) return null;
  const less = (entry.nutrients[1079] ?? 0) + (entry.nutrients[1086] ?? 0) + (entry.nutrients[9002] ?? 0);
  return Math.max(carbs - less, 0);
}

// Like averaged_days: the finished days, or every logged day when none are.
function averagedDays(start: string, end: string): string[] {
  const logged = datesBetween(start, end).filter((date) => entriesFor(date).length > 0);
  const finished = logged.filter(isFinished);
  return start === end || finished.length === 0 ? logged : finished;
}

// Like the database, a nutrient averages over the days that have any value for it.
function averageOf(entries: FoodEntry[], id: number): { average: number | null; known: number } {
  const withData = entries.filter((entry) => amount(entry, id) != null);
  const days = new Set(withData.map((entry) => entry.diary_date)).size;
  const sum = withData.reduce((total, entry) => total + amount(entry, id)!, 0);
  return { average: days ? Math.round((sum / days) * 10) / 10 : null, known: withData.length };
}

function contributors(entries: FoodEntry[], id: number) {
  const byFood = new Map<string, { amount: number; entries: number }>();
  for (const entry of entries) {
    const value = amount(entry, id);
    if (value == null) continue;
    const current = byFood.get(entry.name) ?? { amount: 0, entries: 0 };
    byFood.set(entry.name, { amount: current.amount + value, entries: current.entries + 1 });
  }
  return [...byFood].map(([food_name, row]) => ({ food_name, ...row })).sort((a, b) => b.amount - a.amount);
}

// The live demo's review, worked out from its own diary so it matches the other screens.
const LESS_SALT: Record<string, string> = {
  "Chicken burrito bowl": "Next time you get the burrito bowl, ask for half the cheese and extra beans. That's less salt and more fiber in the same lunch.",
  "Cheese pizza": "On the next pizza night, have one slice less with some broccoli beside it. That's less salt and more fiber.",
  Cheeseburger: "Next time you get the cheeseburger, have broccoli instead of the fries. That's less salt and more fiber.",
};
function liveReview(weeksAgo: number): WeeklyReview {
  const start = addDays(bucketStart("week", today), -7 * weeksAgo);
  const week = datesBetween(start, addDays(start, 6));
  const before = datesBetween(addDays(start, -28), addDays(start, -1));
  const finished = week.filter(isFinished);
  const entries = finished.flatMap(entriesFor);
  const usual = before.filter(isFinished).flatMap(entriesFor);
  const average = (id: number) => averageOf(entries, id).average ?? 0;
  const say = (value: number) => Math.round(value).toLocaleString("en-US");
  const percent = (value: number, of: number) => `${Math.round((value / of) * 100)}%`;
  const [salty] = contributors(entries, 1093);
  const [first, second] = contributors(entries, 1079);
  const sodium = entries.reduce((sum, entry) => sum + (amount(entry, 1093) ?? 0), 0);
  return {
    id: `review-${weeksAgo}`,
    period_start: start,
    period_end: addDays(start, 6),
    headline: average(1093) > 2300 * 1.1
      ? `Sodium averaged ${say(average(1093))} mg a day, ${percent(average(1093), 2300)} of the limit`
      : `Protein averaged ${say(average(1003))} g a day, ${percent(average(1003), 150)} of your target`,
    points: [
      `${salty.food_name} gave ${percent(salty.amount, sodium)} of the week's sodium, more than anything else you logged.`,
      `Fiber averaged ${say(average(1079))} g a day, ${percent(average(1079), 28)} of the goal. ${first.food_name} and ${second.food_name.toLowerCase()} gave the most.`,
      average(1093) > 2300 * 1.1
        ? `Protein averaged ${say(average(1003))} g a day, ${percent(average(1003), 150)} of your target.`
        : `Sodium averaged ${say(average(1093))} mg a day, ${percent(average(1093), 2300)} of the limit.`,
    ],
    suggestion: average(1093) > 2300 * 1.1
      ? LESS_SALT[salty.food_name] ?? LESS_SALT["Cheese pizza"]
      : "On days without a snack, have a cup of Greek yogurt. It adds 20 g of protein for 146 calories.",
    facts: {
      finished_days: finished.length,
      days: week.map((date, index) => ({ day: `${DAY_NAMES[index]}, ${date}`, calories: Math.round(totals(entriesFor(date)).kcal), counted: finished.includes(date) })),
      compared_with: { finished_days: before.filter(isFinished).length, days_left_out: before.filter((date) => !isFinished(date)).length },
      averages: ([["Calories", 1008, KCAL_TARGET], ["Protein", 1003, 150], ["Net carbs", 9001, 200], ["Fat", 1004, 78]] as const).map(([name, id, target]) => ({
        name, unit: id === 1008 ? "kcal" : "g", average: Math.round(average(id)), target, usual: Math.round(averageOf(usual, id).average ?? 0),
      })),
    },
    // Already read, so Today opens on the food.
    created_at: new Date(Date.now() - weeksAgo * 7 * 86_400_000 - 1000).toISOString(),
  };
}

function totals(entries: FoodEntry[]) {
  const sum = (key: "kcal" | "protein_g" | "carbs_g" | "fat_g") =>
    entries.reduce((total, entry) => total + (entry[key] ?? 0), 0);
  return { kcal: sum("kcal"), protein_g: sum("protein_g"), carbs_g: sum("carbs_g"), fat_g: sum("fat_g") };
}

function datesBetween(start: string, end: string): string[] {
  const dates = [];
  for (let date = start; date <= end; date = addDays(date, 1)) dates.push(date);
  return dates;
}

const NUTRIENTS: [number, string, string, string, number | null, number | null][] = [
  [1008, "Energy", "kcal", "general", null, null],
  [1005, "Carbohydrates", "g", "carbohydrates", 275, null],
  [9001, "Net Carbs", "g", "carbohydrates", 200, null],
  [1079, "Fiber", "g", "carbohydrates", 28, null],
  [1004, "Fat", "g", "lipids", 78, null],
  [1258, "Saturated Fat", "g", "lipids", null, 20],
  [1003, "Protein", "g", "protein", 150, null],
  [1162, "Vitamin C", "mg", "vitamins", 90, null],
  [1114, "Vitamin D", "µg", "vitamins", 20, null],
  [1087, "Calcium", "mg", "minerals", 1300, null],
  [1089, "Iron", "mg", "minerals", 18, null],
  [1093, "Sodium", "mg", "minerals", null, 2300],
];

const MEAL_WORDS = ["breakfast", "lunch", "dinner", "snack"] as const;

// Stands in for Claude: picks the log up, then turns it into diary rows.
function answer(id: string) {
  const changed = () => listeners.forEach((callback) => callback());
  setTimeout(() => {
    const at = pending.findIndex((item) => item.id === id);
    if (at < 0 || pending[at].status !== "pending") return;
    // The real wait is minutes long, so nobody is still typing a change when it ends.
    if (document.querySelector('[aria-label="Edit entry"]')) return answer(id);
    // A new object, or the screen can't tell that anything changed.
    pending[at] = { ...pending[at], status: "processing" };
    changed();
    setTimeout(finish, 3400);
  }, 1200);
  const finish = () => {
    const at = pending.findIndex((item) => item.id === id);
    if (at < 0) return;
    const [input] = pending.splice(at, 1);
    const text = input.raw_text.toLowerCase();
    const hour = Number(input.local_time?.slice(0, 2) ?? 12);
    const meal = MEAL_WORDS.find((word) => text.includes(word)) ?? (hour < 11 ? "breakfast" : hour < 16 ? "lunch" : "dinner");
    const { foods, skipped } = readMeal(input.raw_text);
    // What it couldn't read stays as a card, so nothing goes missing without a word.
    if (skipped.length > 0 || foods.length === 0) {
      const raw_text = foods.length > 0 ? skipped.join(", ") : input.raw_text;
      pending.push({ ...input, raw_text, status: "failed", error: "This demo only knows 20 foods, such as salmon, rice, eggs and pizza. The real app would have Claude look this one up." });
    }
    for (const food of foods) loggedEntries.push(toEntry(food, { id: newId("logged"), input_id: input.id, diary_date: input.local_date, meal }));
    changed();
  };
}

// Down slowly to 160.4 today, with the small ups and downs a scale shows. A date always has the same weight.
function weightOn(date: string): number {
  if (date === today) return 160.4;
  const daysAgo = (Date.parse(today) - Date.parse(date)) / 86_400_000;
  return Math.round((160.4 + 6 * (1 - Math.exp(-daysAgo / 180)) + chance(date, 7) - 0.5) * 10) / 10;
}

export const demoApi: Api = {
  getUserEmail: async () => "demo@morsel.test",
  signIn: async () => {},
  signOut: async () => {},
  onAuthChange: () => () => {},
  subscribe(callback) {
    listeners.add(callback);
    return () => listeners.delete(callback);
  },

  async day(date): Promise<DayData> {
    const foods = entriesFor(date);
    return {
      inputs: pending.filter((input) => input.local_date === date),
      foods,
      exercise: foods.length ? [{ id: "x", name: "Walking", duration_min: 30, kcal_burned: 130, assumption: "moderate pace" }] : [],
      biometrics: foods.length ? [{ id: "b", diary_date: date, metric: "weight", value: weightOn(date), unit: "lb" }] : [],
      notes: notes.filter((item) => item.date === date).map((item) => item.note),
      finished: isFinished(date),
    };
  },

  async setDayFinished(date, finished) {
    dayMarks.set(date, finished);
  },

  async addInput({ tz: _tz, ...input }) {
    if (!pending.some((item) => item.id === input.id)) pending.push({ ...input, status: "pending", error: null });
    if (live) answer(input.id);
  },

  stuckInputs: async () => pending.filter((input) => input.id === "demo-stuck"),

  async updateInputText(id, text) {
    const at = pending.findIndex((item) => item.id === id);
    if (at < 0) return;
    const wasRead = pending[at].status === "failed";
    pending[at] = { ...pending[at], raw_text: text, status: "pending", error: null };
    if (live && wasRead) answer(id);
  },

  async cancelInput(id) {
    pending.splice(pending.findIndex((item) => item.id === id), 1);
  },

  async retryInput(id) {
    const at = pending.findIndex((item) => item.id === id);
    if (!live || at < 0) return;
    pending[at] = { ...pending[at], status: "pending", error: null };
    answer(id);
  },

  async deleteEntry(entry) {
    deleted.add(entry.id);
  },

  async editEntryGrams(id, grams) {
    editedGrams.set(id, grams);
  },

  importedServings: async (date) => (date === IMPORTED_DAY ? IMPORTED_FOODS : []),

  processNow: async () => ({ started: true }),

  async rangeTotals(start, end, bucket): Promise<RangeRow[]> {
    const key = (date: string) => {
      if (bucket === "day") return date;
      if (bucket === "month") return `${date.slice(0, 7)}-01`;
      if (bucket === "year") return `${date.slice(0, 4)}-01-01`;
      const day = new Date(`${date}T00:00:00Z`).getUTCDay();
      return addDays(date, -((day + 6) % 7));
    };
    const groups = new Map<string, { finished: boolean; totals: ReturnType<typeof totals> }[]>();
    for (const date of datesBetween(start, end)) {
      const entries = entriesFor(date);
      if (entries.length === 0) continue;
      groups.set(key(date), [...(groups.get(key(date)) ?? []), { finished: isFinished(date), totals: totals(entries) }]);
    }
    return [...groups].map(([bucketDate, logged]) => {
      const finished = logged.filter((day) => day.finished);
      const days = (finished.length ? finished : logged).map((day) => day.totals);
      const avg = (field: keyof ReturnType<typeof totals>) =>
        Math.round((days.reduce((sum, day) => sum + day[field], 0) / days.length) * 10) / 10;
      return {
        bucket: bucketDate,
        logged_days: logged.length,
        finished_days: finished.length,
        kcal: avg("kcal"),
        protein_g: avg("protein_g"),
        carbs_g: avg("carbs_g"),
        fat_g: avg("fat_g"),
        fiber_g: null,
        kcal_burned: 130,
      };
    });
  },

  async nutrientReport(start, end): Promise<NutrientRow[]> {
    const entries = averagedDays(start, end).flatMap(entriesFor);
    return [...NUTRIENTS, ...(live ? MORE_NUTRIENTS : [])].map(([id, name, unit, category, min, max], index) => {
      const { average, known } = averageOf(entries, id);
      return {
        nutrient_id: id,
        name,
        unit,
        category,
        sort_order: index,
        avg_per_day: average,
        entries_with_data: known,
        entries_total: entries.length,
        target_min: id === 1008 ? KCAL_TARGET : min,
        target_max: max,
      };
    });
  },

  nutrientContributors: async (id, start, end) => contributors(averagedDays(start, end).flatMap(entriesFor), id),

  async weight(start, end): Promise<Biometric[]> {
    return datesBetween(start, end)
      .filter((date) => entriesFor(date).length > 0)
      .map((date) => ({
        id: date,
        diary_date: date,
        metric: "weight",
        value: weightOn(date),
        unit: "lb",
      }));
  },

  weeklyReviews: async () => (live ? [1, 2, 3].map(liveReview) : reviews),

  lastRun: async () => (stuck ? {
    status: "stale",
    started_at: new Date(Date.now() - 9 * 60_000).toISOString(),
    finished_at: new Date(Date.now() - 4 * 60_000).toISOString(),
    inputs_done: 0,
    inputs_failed: 0,
    summary: null,
    error: "Claude didn't start",
    session_url: null,
    last_seen_at: null,
  } : {
    status: "done",
    started_at: new Date(Date.now() - 42 * 60_000).toISOString(),
    finished_at: new Date(Date.now() - 41 * 60_000).toISOString(),
    inputs_done: 2,
    inputs_failed: 0,
    summary: "Processed 2 entries",
    error: null,
    session_url: null,
    last_seen_at: new Date(Date.now() - 41 * 60_000).toISOString(),
  }),

  createShortcutToken: async () => ({
    token: "demo0000000000000000000000000000",
    url: "https://example.test/functions/v1/ingest?reply=text",
  }),

  pushState: async () => push,
  async turnOnPush() {
    push = "on";
  },
  async turnOffPush() {
    push = "off";
  },
  keepPushOn: async () => {},

  savedMeals: async () => structuredClone(savedMeals).sort((a, b) => a.name.localeCompare(b.name)),

  async mealFoods(entryIds) {
    const dates = new Set(entryIds.map((id) => id.slice(0, 10)));
    const entries = [...dates].flatMap(entriesFor).filter((entry) => entryIds.includes(entry.id) && entry.grams);
    return entries.map((entry): MealFood => ({
      id: newId("item"),
      name: entry.name,
      grams: entry.grams!,
      quantity_text: entry.quantity_text,
      per_100g: Object.fromEntries(
        Object.entries(entry.nutrients).map(([id, value]) => [id, value == null ? null : (value * 100) / entry.grams!]),
      ),
      food_id: null,
      micros_food_id: null,
      source: entry.source,
      confidence: entry.confidence,
      assumption: entry.assumption,
      entry_id: entry.id,
    }));
  },

  async createSavedMeal({ id, name, foods }) {
    if (savedMeals.some((meal) => meal.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`You already have a meal called ${name}.`);
    }
    savedMeals.push({
      id,
      name,
      items: foods.map((food, position) => ({
        id: food.id,
        name: food.name,
        grams: food.grams,
        quantity_text: food.quantity_text,
        per_100g: food.per_100g,
        position,
        confidence: food.confidence,
        assumption: food.assumption,
      })),
    });
    const group = { saved_meal_id: id, group_id: newId("group"), group_name: name, group_servings: 1 };
    for (const food of foods) if (food.entry_id) grouped.set(food.entry_id, group);
  },

  async renameSavedMeal(id, name) {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) throw new Error("A name needs 1 to 80 characters.");
    if (savedMeals.some((meal) => meal.id !== id && meal.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`You already have a meal called ${trimmed}.`);
    }
    findMeal(id).name = trimmed;
  },

  async deleteSavedMeal(id) {
    savedMeals.splice(savedMeals.findIndex((meal) => meal.id === id), 1);
  },

  async setMealItemGrams(id, grams) {
    const item = savedMeals.flatMap((meal) => meal.items).find((candidate) => candidate.id === id);
    if (!item) throw new Error("That food isn't in this meal any more.");
    Object.assign(item, {
      grams,
      quantity_text: `${grams} g`,
      assumption: null,
      confidence: item.confidence === "low" ? "medium" : item.confidence,
    });
  },

  async removeMealItem(id) {
    for (const meal of savedMeals) meal.items = meal.items.filter((item) => item.id !== id);
  },

  async addMealItem(meal, food, grams) {
    const saved = findMeal(meal.id);
    saved.items.push({
      id: newId("item"),
      name: food.name,
      grams,
      quantity_text: `${grams} g`,
      per_100g: food.per_100g,
      position: Math.max(-1, ...saved.items.map((item) => item.position)) + 1,
      confidence: "high",
      assumption: null,
    });
  },

  async searchFoods(query) {
    const words = query.trim().toLowerCase();
    if (words.length < 2) return [];
    return DEMO_CHOICES.filter((choice) => choice.name.toLowerCase().includes(words));
  },

  async logSavedMeal(id, date, slot, servings) {
    const meal = findMeal(id);
    if (meal.items.length === 0) throw new Error(`${meal.name} has no foods to log`);
    const groupId = newId("group");
    for (const item of meal.items) {
      const grams = Math.round(item.grams * servings * 1000) / 1000;
      const nutrients = Object.fromEntries(
        Object.entries(item.per_100g).map(([key, value]) => [key, value == null ? null : (value * grams) / 100]),
      );
      loggedEntries.push({
        id: newId("logged"),
        input_id: null,
        name: item.name,
        diary_date: date,
        eaten_at: null,
        meal: slot,
        quantity_text: servings === 1 ? item.quantity_text : null,
        grams,
        nutrients,
        kcal: nutrients[1008] ?? null,
        protein_g: nutrients[1003] ?? null,
        carbs_g: nutrients[1005] ?? null,
        fat_g: nutrients[1004] ?? null,
        fiber_g: nutrients[1079] ?? null,
        source: "usda",
        confidence: item.confidence,
        assumption: item.assumption,
        reasoning: `From your saved meal ${meal.name}`,
        saved_meal_id: meal.id,
        group_id: groupId,
        group_name: meal.name,
        group_servings: servings,
      });
    }
  },

  async deleteEntryGroup(groupId) {
    for (const entry of loggedEntries) if (entry.group_id === groupId) deleted.add(entry.id);
    for (const [id, group] of grouped) if (group.group_id === groupId) deleted.add(id);
  },
};
