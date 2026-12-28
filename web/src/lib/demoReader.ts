// Reads a typed meal for the demo and for the showcase page, which has a copy built in by
// showcase/build.mjs. It knows 20 foods and simple amounts. The real app has Claude read you instead.
// No imports here, so the page can use this file as it is.

interface DemoFood {
  name: string;
  match: RegExp;
  // What one of it weighs, and how that's said.
  grams: number;
  unit: string;
  // kcal, protein, carbs, fat, fiber and sodium for one.
  main: [number, number, number, number, number | null, number];
  // The nutrients in MORE_IDS, for one. Null where a label or menu doesn't say.
  more: (number | null)[];
  source?: string;
  assumption?: string;
}

const MAIN_IDS = [1008, 1003, 1005, 1004, 1079, 1093];
// Saturated fat, sugars, cholesterol, calcium, iron, potassium, magnesium, zinc, phosphorus, selenium,
// vitamins A, C and D, B12, folate, choline, K, B1, B2, B3 and B6.
const MORE_IDS = [1258, 2000, 1253, 1087, 1089, 1092, 1090, 1095, 1091, 1103, 1106, 1162, 1114, 1178, 1177, 1180, 1185, 1165, 1166, 1167, 1175];
const __ = null;

const FOODS: DemoFood[] = [
  { name: "Chicken burrito bowl", match: /\bburritos?( bowls?)?\b/, grams: 450, unit: "bowl", main: [718, 44, 67, 28, 12, 1480], more: [10, 5, 125, 210, 4.2, __, __, __, __, __, __, __, __, __, __, __, __, __, __, __, __], source: "web", assumption: "Used the brand's published nutrition" },
  { name: "Scrambled eggs", match: /\beggs?\b/, grams: 61, unit: "egg", main: [91, 6.1, 1, 6.7, 0, 88], more: [2, 0.8, 169, 40, 0.8, 81, 7, 0.6, 101, 14, 98, 0, 1.1, 0.5, 22, 130, 2.4, 0, 0.2, 0.1, 0.1] },
  { name: "Sourdough toast", match: /\b(toast|sourdough|bread)\b/, grams: 50, unit: "slice", main: [137, 5.5, 26, 0.9, 1.2, 290], more: [0.2, 1.5, 0, 26, 1.9, 58, 14, 0.5, 55, 14, 0, 0, 0, 0, 70, 4, 0.3, 0.4, 0.2, 2.8, 0.1], assumption: "1 slice is about 50 g" },
  { name: "Butter", match: /\bbutter\b/, grams: 14, unit: "tbsp", main: [102, 0.1, 0, 11.5, 0, 91], more: [7.3, 0, 31, 3, 0, 3, 0, 0, 3, 0.1, 97, 0, 0.2, 0, 0, 2.7, 1, 0, 0, 0, 0], assumption: "1 tablespoon" },
  { name: "Black coffee", match: /\bcoffees?\b/, grams: 240, unit: "cup", main: [2, 0.3, 0, 0, 0, 5], more: [0, 0, 0, 5, 0, 116, 7, 0, 7, 0, 0, 0, 0, 0, 5, 6.2, 0.2, 0, 0.2, 0.5, 0] },
  { name: "Banana", match: /\bbananas?\b/, grams: 118, unit: "medium", main: [105, 1.3, 27, 0.4, 3.1, 1], more: [0.1, 14.4, 0, 6, 0.3, 422, 32, 0.2, 26, 1.2, 4, 10.3, 0, 0, 24, 11.6, 0.6, 0, 0.1, 0.8, 0.4] },
  { name: "Apple", match: /\bapples?\b/, grams: 182, unit: "medium", main: [95, 0.5, 25, 0.3, 4.4, 2], more: [0, 19, 0, 11, 0.2, 195, 9, 0.1, 20, 0, 5, 8.4, 0, 0, 5, 6.2, 4, 0, 0.1, 0.2, 0.1] },
  { name: "Oatmeal", match: /\b(oatmeal|oats|porridge)\b/, grams: 234, unit: "bowl", main: [158, 5.9, 27, 3.2, 4, 115], more: [0.7, 0.6, 0, 21, 2.1, 164, 63, 2.3, 180, 12.6, 0, 0, 0, 0, 14, 17, 0.7, 0.2, 0, 0.5, 0], assumption: "1 cup, cooked" },
  { name: "Greek yogurt", match: /\byogh?urts?\b/, grams: 245, unit: "cup", main: [146, 20, 9, 3.8, 0, 88], more: [2.4, 8.7, 24, 282, 0.1, 345, 27, 1.3, 335, 24, 2, 2, 0, 1.8, 17, 37, 0, 0.1, 0.7, 0.5, 0.2] },
  { name: "Avocado", match: /\bavocados?\b/, grams: 150, unit: "avocado", main: [240, 3, 12.8, 22, 10, 11], more: [3.2, 1, 0, 18, 0.8, 728, 44, 1, 78, 0.6, 10, 15, 0, 0, 122, 21, 31.5, 0.1, 0.2, 2.6, 0.4] },
  { name: "Grilled chicken breast", match: /\bchicken\b/, grams: 140, unit: "breast", main: [231, 43, 0, 5, 0, 104], more: [1.4, 0, 119, 21, 1.5, 358, 41, 1.4, 319, 38.6, 8, 0, 0.1, 0.5, 6, 119, 0.4, 0.1, 0.2, 19.2, 0.8], assumption: "1 breast is about 140 g" },
  { name: "Grilled salmon", match: /\bsalmon\b/, grams: 150, unit: "fillet", main: [309, 33, 0, 18.5, 0, 92], more: [3.7, 0, 95, 23, 0.5, 576, 45, 0.6, 378, 62, 104, 5.6, 19.7, 4.2, 51, 136, 0.2, 0.5, 0.2, 12, 1], assumption: "1 fillet is about 150 g" },
  { name: "White rice, cooked", match: /\brice\b/, grams: 158, unit: "cup", main: [205, 4.3, 44.5, 0.4, 0.6, 2], more: [0.1, 0.1, 0, 16, 1.9, 55, 19, 0.8, 68, 11.8, 0, 0, 0, 0, 92, 3.3, 0, 0.3, 0, 2.3, 0.1], assumption: "1 cup, cooked" },
  { name: "Steamed broccoli", match: /\bbroccoli\b/, grams: 156, unit: "cup", main: [55, 3.7, 11.2, 0.6, 5.1, 64], more: [0.1, 2.2, 0, 62, 1, 457, 33, 0.7, 105, 2.5, 120, 101, 0, 0, 168, 63, 220, 0.1, 0.2, 0.9, 0.3] },
  { name: "Cheese pizza", match: /\bpizzas?\b/, grams: 107, unit: "slice", main: [285, 12.2, 35.7, 10.4, 2.5, 640], more: [4.8, 3.8, 18, 201, 2.7, 184, 26, 1.4, 231, 21, 74, 1.5, 0, 0.5, 100, 18, 7, 0.4, 0.2, 4.1, 0.1] },
  { name: "French fries", match: /\bfries\b/, grams: 117, unit: "medium", main: [365, 4, 48, 17, 4.4, 246], more: [2.7, 0.3, 0, 21, 0.9, 677, 41, 0.6, 146, 0.6, 0, 11, 0, 0, 35, __, 13, 0.2, 0, 3.5, 0.4] },
  { name: "Cheeseburger", match: /\b(cheese)?burgers?\b/, grams: 199, unit: "burger", main: [535, 30, 40, 28, 2, 1050], more: [12, 10, 95, 150, 4, __, __, __, __, __, __, __, __, __, __, __, __, __, __, __, __], source: "web", assumption: "A quarter-pound burger with cheese" },
  { name: "Protein shake", match: /\bshakes?\b/, grams: 330, unit: "bottle", main: [160, 30, 4, 3, 1, 280], more: [0.5, 1, 25, 450, 1, 300, __, __, __, __, __, __, __, __, __, __, __, __, __, __, __], source: "off" },
  { name: "Almonds", match: /\balmonds?\b/, grams: 28, unit: "handful", main: [164, 6, 6.1, 14.2, 3.5, 0], more: [1.1, 1.2, 0, 76, 1.1, 208, 77, 0.9, 136, 1.2, 0, 0, 0, 0, 12, 15, 0, 0.1, 0.3, 1, 0], assumption: "1 handful is about 28 g" },
  { name: "Orange juice", match: /\b(orange juice|oj)\b/, grams: 248, unit: "glass", main: [112, 1.7, 25.8, 0.5, 0.5, 2], more: [0.1, 20.8, 0, 27, 0.5, 496, 27, 0.1, 42, 0.2, 25, 124, 0, 0, 74, 15, 0.2, 0.2, 0.1, 1, 0.1] },
  { name: "Lager beer", match: /\bbeers?\b/, grams: 356, unit: "can", main: [153, 1.6, 12.6, 0, 0, 14], more: [0, 0, 0, 14, 0, 96, 21, 0, 50, 2.1, 0, 0, 0, 0.1, 21, 36, 0, 0, 0.1, 1.8, 0.2] },
];

const WORDS: Record<string, number> = {
  quarter: 0.25, half: 0.5, a: 1, an: 1, one: 1, two: 2, couple: 2, three: 3, few: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12,
};
const GLYPHS: Record<string, number> = { "¼": 0.25, "½": 0.5, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };
const COUNT = new RegExp(`(?<![\\w/.])(\\d+ \\d/\\d|\\d/\\d|\\d*[${Object.keys(GLYPHS).join("")}]|\\d*\\.\\d+|\\d+|${Object.keys(WORDS).join("|")})(?![\\w/])`, "g");
const WEIGHT = /(\d*\.\d+|\d+)\s*(g|grams?|oz|ounces?|lbs?|pounds?)\b/;
const GRAMS: Record<string, number> = { g: 1, o: 28.35, l: 453.6, p: 453.6 };
// Words that don't name a food, so leaving them out needs no mention.
const FILLER = /\b(the|some|for|had|ate|then|also|just|about|around|this|last|usual|small|medium|large|big|breakfast|lunch|dinner|snack|morning|afternoon|evening|night|today|yesterday|cups?|slices?|pieces?|bowls?|glass(es)?|cans?|bottles?|handfuls?|tbsp|tablespoons?|fillets?|breasts?)\b/g;

export interface ReadFood {
  name: string;
  quantity: string;
  grams: number;
  nutrients: Record<string, number | null>;
  source: string;
  assumption: string | null;
  // Where the food's name is in the text.
  from: number;
  to: number;
}

const round = (value: number) => Math.round(value * 10) / 10;

function toNumber(said: string): number {
  if (said in WORDS) return WORDS[said];
  const [, whole, top, bottom] = said.match(/^(?:(\d+) )?(\d)\/(\d)$/) ?? [];
  if (bottom) return Number(whole ?? 0) + Number(top) / Number(bottom);
  const glyph = said.at(-1)!;
  return glyph in GLYPHS ? Number(said.slice(0, -1)) + GLYPHS[glyph] : Number(said);
}

// The last number said, so "a couple of eggs" is 2. A dozen multiplies the one before it.
function amountIn(text: string): number | null {
  const said = [...text.matchAll(COUNT)].map(([, word]) => word);
  const last = said.at(-1);
  if (last === undefined) return null;
  return last === "dozen" && said.length > 1 ? 12 * toNumber(said.at(-2)!) : toNumber(last);
}

function quantityText(count: number, unit: string): string {
  const glyph = Object.keys(GLYPHS).find((key) => Math.abs(count % 1 - GLYPHS[key]) < 0.01);
  const said = glyph ? `${Math.floor(count) || ""}${glyph}` : String(Math.round(count * 100) / 100);
  return `${said} ${unit}${count <= 1 || unit === "medium" ? "" : unit === "glass" ? "es" : "s"}`;
}

// Blanks a match without moving the rest, so the page can still mark each food where it was typed.
const blank = (match: string) => " ".repeat(match.length);

// Commas, new lines and words like "and" separate foods. Each takes the number said before it, a
// weight anywhere beside it, or an amount said straight after, as in "pizza, three slices".
export function readMeal(text: string): { foods: ReadFood[]; skipped: string[] } {
  const found: { food: DemoFood; count: number | null; quantity?: string; from: number; to: number }[] = [];
  const skipped: string[] = [];
  let at = 0;
  const plain = text.toLowerCase()
    .replace(/\b(no|without|hold the)\s+(any |the )?[a-z]+/g, blank)
    .replace(/\b(half|quarter)( of)? an?\b/g, (match, word: string) => word.padEnd(match.length))
    .replace(/\b(\w+) and a half\b/g, (match, word: string) => (word in WORDS || /^\d+$/.test(word) ? String(toNumber(word) + 0.5).padEnd(match.length) : match));
  for (const part of plain.split(/([,;&+\n]|\band\b|\bwith\b|\bplus\b|\.(?!\d))/)) {
    const food = FOODS.find((candidate) => candidate.match.test(part));
    const weight = part.match(WEIGHT);
    const last = found.at(-1);
    if (food) {
      const { 0: name, index = 0 } = part.match(food.match)!;
      const where = { from: at + index, to: at + index + name.length };
      if (weight) found.push({ food, count: Math.min(Number(weight[1]) * GRAMS[weight[2][0]], 5000) / food.grams, quantity: `${weight[1]} ${weight[2]}`, ...where });
      else found.push({ food, count: amountIn(part.slice(0, index)), ...where });
    } else if (last && last.count === null && (weight || new RegExp(`\\b${last.food.unit}(s|es)?\\b`).test(part))) {
      last.count = weight ? Math.min(Number(weight[1]) * GRAMS[weight[2][0]], 5000) / last.food.grams : amountIn(part);
      if (weight) last.quantity = `${weight[1]} ${weight[2]}`;
    } else if (/[a-z]{3,}/.test(part.replace(COUNT, "").replace(FILLER, "")) && !/^(and|with|plus)$/.test(part)) {
      skipped.push(part.trim());
    }
    at += part.length;
  }
  const foods = found.filter(({ count }) => count !== 0).map(({ food, count, quantity, from, to }) => {
    const times = quantity ? count! : Math.min(count ?? 1, 24);
    const values = [...MAIN_IDS.map((id, index) => [id, food.main[index]] as const), ...MORE_IDS.map((id, index) => [id, food.more[index]] as const)];
    return {
      name: food.name,
      quantity: quantity ?? quantityText(times, food.unit),
      grams: round(food.grams * times),
      nutrients: Object.fromEntries(values.map(([id, value]) => [id, value == null ? null : round(value * times)])),
      source: food.source ?? "usda",
      assumption: quantity ? null : food.assumption ?? null,
      from,
      to,
    };
  });
  return { foods, skipped };
}
