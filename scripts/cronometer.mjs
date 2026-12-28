// Turns a Cronometer export into Morsel's shape. The daily summary carries the nutrients.
// The servings file only lists foods and amounts, because Cronometer's export has no
// per-food nutrients.

// Cronometer column, Morsel nutrient ID (USDA's where it exists), and the factor to Morsel's unit.
export const COLUMNS = {
  "Energy (kcal)": ["1008", 1],
  "Alcohol (g)": ["1018", 1],
  "Caffeine (mg)": ["1057", 1],
  "Water (g)": ["1051", 1],
  "B1 (Thiamine) (mg)": ["1165", 1],
  "B2 (Riboflavin) (mg)": ["1166", 1],
  "B3 (Niacin) (mg)": ["1167", 1],
  "B5 (Pantothenic Acid) (mg)": ["1170", 1],
  "B6 (Pyridoxine) (mg)": ["1175", 1],
  "B12 (Cobalamin) (µg)": ["1178", 1],
  "Folate (µg)": ["1177", 1],
  "Vitamin A (µg)": ["1106", 1],
  "Vitamin C (mg)": ["1162", 1],
  "Vitamin D (IU)": ["1114", 0.025], // 40 IU is 1 µg
  "Vitamin E (mg)": ["1109", 1],
  "Vitamin K (µg)": ["1185", 1],
  "Calcium (mg)": ["1087", 1],
  "Copper (mg)": ["1098", 1],
  "Iron (mg)": ["1089", 1],
  "Magnesium (mg)": ["1090", 1],
  "Manganese (mg)": ["1101", 1],
  "Phosphorus (mg)": ["1091", 1],
  "Potassium (mg)": ["1092", 1],
  "Selenium (µg)": ["1103", 1],
  "Sodium (mg)": ["1093", 1],
  "Zinc (mg)": ["1095", 1],
  // Cronometer also subtracts sugar alcohols, so its own figure is kept.
  "Net Carbs (g)": ["9001", 1],
  "Carbs (g)": ["1005", 1],
  "Fiber (g)": ["1079", 1],
  "Starch (g)": ["1009", 1],
  "Sugars (g)": ["2000", 1],
  "Added Sugars (g)": ["1235", 1],
  "Fat (g)": ["1004", 1],
  "Cholesterol (mg)": ["1253", 1],
  "Monounsaturated (g)": ["1292", 1],
  "Polyunsaturated (g)": ["1293", 1],
  "Saturated (g)": ["1258", 1],
  "Trans-Fats (g)": ["1257", 1],
  "ALA (g)": ["1404", 1],
  "DHA (g)": ["1272", 1],
  "EPA (g)": ["1278", 1],
  "LA (g)": ["1316", 1],
  "Cystine (g)": ["1216", 1],
  "Histidine (g)": ["1221", 1],
  "Isoleucine (g)": ["1212", 1],
  "Leucine (g)": ["1213", 1],
  "Lysine (g)": ["1214", 1],
  "Methionine (g)": ["1215", 1],
  "Phenylalanine (g)": ["1217", 1],
  "Protein (g)": ["1003", 1],
  "Threonine (g)": ["1211", 1],
  "Tryptophan (g)": ["1210", 1],
  "Tyrosine (g)": ["1218", 1],
  "Valine (g)": ["1219", 1],
};

// Columns Morsel has no nutrient for. Left out rather than guessed.
export const SKIPPED = [
  "Oxalate (mg)", "Phytate (mg)", "Insoluble Fiber (g)", "Soluble Fiber (g)",
  "Omega-3 (g)", "Omega-6 (g)", "AA (g)", "Completed",
];

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell !== ""));
}

const round = (value) => Math.round(value * 1000) / 1000;

export function readDays(text) {
  const [header, ...rows] = parseCsv(text);
  if (header[0] !== "Date") throw new Error("the daily summary should start with a Date column");
  const unknown = header.slice(1).filter((name) => !COLUMNS[name] && !SKIPPED.includes(name));
  if (unknown.length) throw new Error(`unexpected columns: ${unknown.join(", ")}`);

  return rows.map((row) => {
    const nutrients = {};
    header.forEach((name, i) => {
      const mapped = COLUMNS[name];
      if (!mapped || row[i] === "") return; // blank means unknown, so it stays out
      const value = Number(row[i]);
      if (!Number.isFinite(value)) throw new Error(`${row[0]}: ${name} is "${row[i]}", not a number`);
      nutrients[mapped[0]] = round(value * mapped[1]);
    });
    return { date: row[0], nutrients };
  });
}

export function readServings(text) {
  const [header, ...rows] = parseCsv(text);
  const col = (name) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`the servings file has no ${name} column`);
    return i;
  };
  const [day, name, amount, category] = ["Day", "Food Name", "Amount", "Category"].map(col);
  const position = {};
  return rows.map((row) => {
    position[row[day]] = (position[row[day]] ?? -1) + 1;
    return {
      date: row[day],
      position: position[row[day]],
      food_name: row[name],
      amount: row[amount] || null,
      category: row[category] || null,
    };
  });
}

// The payload the import function takes: each day with its food count, plus the food list.
export function buildImport(dailyText, servingsText) {
  // Null without servings.csv, so the import keeps the food lists it already has.
  const servings = servingsText ? readServings(servingsText) : null;
  const counts = {};
  for (const s of servings ?? []) counts[s.date] = (counts[s.date] ?? 0) + 1;
  const days = readDays(dailyText).map((d) => ({ ...d, foods: counts[d.date] ?? 0 }));
  return { days, servings };
}
