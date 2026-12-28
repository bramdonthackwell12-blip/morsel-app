// The weekly review's numbers, and the check on what Claude writes about them. Every figure is
// worked out here, so Claude only chooses which ones matter and puts them into words.

export interface WeekNutrient {
  id: number;
  name: string;
  unit: string;
  average: number | null;
  before: number | null;
  with_data: number;
  entries: number;
  before_with_data: number;
  before_entries: number;
  min: number | null;
  max: number | null;
  total: number | null;
  foods: { name: string; amount: number; times: number }[];
}

// What agent_week returns.
export interface WeekData {
  days: { date: string; finished: boolean; kcal: number | null }[];
  before: { logged: number; finished: number };
  nutrients: WeekNutrient[];
}

interface Line {
  name: string;
  unit: string;
  average: number;
  // The average over the 4 weeks before. Null when too few of those days are finished, or when
  // the two aren't alike enough to compare.
  usual: number | null;
  change_percent: number | null;
}

export interface Facts {
  week: string;
  days_in_week: number;
  finished_days: number;
  days: { day: string; calories: number | null; counted: boolean }[];
  compared_with: { finished_days: number; days_left_out: number } | null;
  averages: (Line & { target: number | null; percent_of_target: number | null })[];
  over_limit: (Line & { limit: number; percent_of_limit: number; main_foods: FoodShare[] })[];
  low: (Line & { goal: number; percent_of_goal: number; percent_of_foods_known: number; main_foods: FoodShare[] })[];
  cannot_tell: string[];
}

export interface FoodShare {
  name: string;
  times_logged: number;
  percent_of_week: number;
}

const MACROS: [number, string][] = [[1008, "Calories"], [1003, "Protein"], [9001, "Net carbs"], [1004, "Fat"]];
// Calories and macros have their own list. Total carbs would only repeat net carbs.
const NOT_LISTED = new Set([...MACROS.map(([id]) => id), 1005]);
// The same rule as "What stands out" in the app (web/src/lib/nutrients.ts). A test holds them
// to the same answer.
const LOW_PERCENT = 70;
const ENOUGH_DATA = 2 / 3;
// A change is only real when nearly every food has a number both times. Otherwise it mostly shows
// which labels list the nutrient.
const COMPARABLE_DATA = 0.9;
// Fewer finished days than this in the 4 weeks before isn't a "usual".
const USUAL_DAYS = 5;

const DAY_MS = 86_400_000;
const dayAfter = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const dayName = (date: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const rounded = (value: number) => (Math.abs(value) < 10 ? Math.round(value * 10) / 10 : Math.round(value));
const percent = (part: number, whole: number) => Math.round((part / whole) * 100);

export function weekFacts(start: string, data: WeekData): Facts {
  const comparable = data.before.finished >= USUAL_DAYS;
  const line = (row: WeekNutrient, name = row.name): Line => {
    const usual = comparable && row.with_data / row.entries >= COMPARABLE_DATA
        && row.before_with_data / row.before_entries >= COMPARABLE_DATA
      ? row.before
      : null;
    return {
      name,
      unit: row.unit,
      average: rounded(row.average!),
      usual: usual === null ? null : rounded(usual),
      change_percent: usual ? percent(row.average! - usual, usual) : null,
    };
  };
  const foods = (row: WeekNutrient): FoodShare[] =>
    row.foods.filter((food) => food.amount > 0 && row.total)
      .map((food) => ({ name: food.name, times_logged: food.times, percent_of_week: percent(food.amount, row.total!) }));

  const known = data.nutrients.filter((row) => row.average !== null);
  const listed = known.filter((row) => !NOT_LISTED.has(row.id));
  const over = listed.filter((row) => row.min === null && row.max && row.average! > row.max)
    .sort((a, b) => b.average! / b.max! - a.average! / a.max!);
  const low = listed.filter((row) => row.min && (row.average! / row.min) * 100 < LOW_PERCENT)
    .sort((a, b) => a.average! / a.min! - b.average! / b.min!);
  // A low total with few labels behind it says more about the labels than the diet.
  const enough = (row: WeekNutrient) => row.with_data / row.entries >= ENOUGH_DATA;

  return {
    week: `${dayName(start)} to ${dayName(dayAfter(start, 6))}`,
    days_in_week: 7,
    finished_days: data.days.filter((day) => day.finished).length,
    days: Array.from({ length: 7 }, (_, index) => {
      const date = dayAfter(start, index);
      const day = data.days.find((item) => item.date === date);
      return { day: dayName(date), calories: day?.kcal == null ? null : Math.round(day.kcal), counted: day?.finished ?? false };
    }),
    compared_with: comparable
      ? { finished_days: data.before.finished, days_left_out: data.before.logged - data.before.finished }
      : null,
    averages: MACROS.flatMap(([id, name]) => {
      const row = known.find((item) => item.id === id);
      if (!row) return [];
      const target = row.min ?? row.max;
      return [{ ...line(row, name), target: target && rounded(target), percent_of_target: target ? percent(row.average!, target) : null }];
    }),
    over_limit: over.map((row) => ({
      ...line(row), limit: rounded(row.max!), percent_of_limit: percent(row.average!, row.max!), main_foods: foods(row),
    })),
    low: low.filter(enough).map((row) => ({
      ...line(row), goal: rounded(row.min!), percent_of_goal: percent(row.average!, row.min!),
      percent_of_foods_known: percent(row.with_data, row.entries), main_foods: foods(row),
    })),
    cannot_tell: low.filter((row) => !enough(row)).map((row) => row.name),
  };
}

export interface Review {
  headline: string;
  points: string[];
  suggestion: string;
}

const LIMITS = { headline: 100, point: 260, suggestion: 260 };
const numbersIn = (text: string) => (text.match(/\d+(?:,\d{3})*(?:\.\d+)?/g) ?? []).map((number) => number.replaceAll(",", ""));

// Why a review can't be saved, in words Claude can act on. A number that isn't in the facts was
// made up or worked out by Claude, and neither belongs in a review.
export function reviewProblems(review: Partial<Record<keyof Review, unknown>>, facts: Facts): string[] {
  const { headline, points, suggestion } = review;
  if (typeof headline !== "string" || typeof suggestion !== "string" || !Array.isArray(points) || points.some((point) => typeof point !== "string")) {
    return ["a review needs headline (text), points (a list of texts) and suggestion (text)"];
  }
  const problems: string[] = [];
  if (points.length < 2 || points.length > 4) problems.push(`give 2 to 4 points, not ${points.length}`);

  const parts: [string, string, number][] = [
    ["headline", headline, LIMITS.headline],
    ...points.map((point, index): [string, string, number] => [`point ${index + 1}`, point as string, LIMITS.point]),
    ["suggestion", suggestion, LIMITS.suggestion],
  ];
  const allowed = new Set(numbersIn(JSON.stringify(facts)));
  for (const [where, text, limit] of parts) {
    if (!text.trim()) problems.push(`${where} is empty`);
    if (text.length > limit) problems.push(`${where} has ${text.length} characters, and the most is ${limit}`);
    if (/[\n*#`_[\]<>]|https?:/.test(text)) problems.push(`${where} must be one plain line, with no formatting or links`);
    const unknown = numbersIn(text).filter((number) => !allowed.has(number));
    if (unknown.length > 0) {
      problems.push(`${where} says ${unknown.join(" and ")}, which isn't in the facts. Copy numbers exactly, without rounding or working out new ones`);
    }
    for (const name of facts.cannot_tell) {
      const plain = name.replace(/ \(.*\)$/, "").toLowerCase();
      if (new RegExp(`\\b${plain.replace(/[^a-z0-9 ]/g, "\\$&")}\\b`).test(text.toLowerCase())) {
        problems.push(`${where} mentions ${name}, which is in cannot_tell. Too few foods list it to say anything`);
      }
    }
  }
  return problems;
}
