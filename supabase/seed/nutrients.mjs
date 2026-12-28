// Generates the nutrient reference migration. IDs are USDA FoodData Central nutrient IDs.
// Default targets are FDA Daily Values, which aren't sex-specific. Your own targets override them.
const groups = {
  general: [
    [1008, "Energy", "kcal"],
    [1051, "Water", "g"],
    [1057, "Caffeine", "mg"],
    [1018, "Alcohol", "g"],
  ],
  carbohydrates: [
    [1005, "Carbohydrates", "g", 275],
    [1079, "Fiber", "g", 28],
    [2000, "Sugars", "g"],
    [1235, "Added Sugars", "g", null, 50],
    [1009, "Starch", "g"],
  ],
  lipids: [
    [1004, "Fat", "g", 78],
    [1258, "Saturated Fat", "g", null, 20],
    [1292, "Monounsaturated Fat", "g"],
    [1293, "Polyunsaturated Fat", "g"],
    [1257, "Trans Fat", "g"],
    [1253, "Cholesterol", "mg", null, 300],
    [1404, "Omega-3 ALA", "g"],
    [1278, "Omega-3 EPA", "g"],
    [1272, "Omega-3 DHA", "g"],
    [1316, "Omega-6 Linoleic Acid", "g"],
  ],
  protein: [
    [1003, "Protein", "g", 50],
    [1210, "Tryptophan", "g"],
    [1211, "Threonine", "g"],
    [1212, "Isoleucine", "g"],
    [1213, "Leucine", "g"],
    [1214, "Lysine", "g"],
    [1215, "Methionine", "g"],
    [1216, "Cystine", "g"],
    [1217, "Phenylalanine", "g"],
    [1218, "Tyrosine", "g"],
    [1219, "Valine", "g"],
    [1220, "Arginine", "g"],
    [1221, "Histidine", "g"],
    [1222, "Alanine", "g"],
    [1223, "Aspartic Acid", "g"],
    [1224, "Glutamic Acid", "g"],
    [1225, "Glycine", "g"],
    [1226, "Proline", "g"],
    [1227, "Serine", "g"],
  ],
  vitamins: [
    [1106, "Vitamin A", "µg", 900],
    [1162, "Vitamin C", "mg", 90],
    [1114, "Vitamin D", "µg", 20],
    [1109, "Vitamin E", "mg", 15],
    [1185, "Vitamin K", "µg", 120],
    [1165, "Thiamin (B1)", "mg", 1.2],
    [1166, "Riboflavin (B2)", "mg", 1.3],
    [1167, "Niacin (B3)", "mg", 16],
    [1170, "Pantothenic Acid (B5)", "mg", 5],
    [1175, "Vitamin B6", "mg", 1.7],
    [1177, "Folate", "µg", 400],
    [1178, "Vitamin B12", "µg", 2.4],
    [1180, "Choline", "mg", 550],
  ],
  minerals: [
    [1087, "Calcium", "mg", 1300],
    [1089, "Iron", "mg", 18],
    [1090, "Magnesium", "mg", 420],
    [1091, "Phosphorus", "mg", 1250],
    [1092, "Potassium", "mg", 4700],
    [1093, "Sodium", "mg", null, 2300],
    [1095, "Zinc", "mg", 11],
    [1098, "Copper", "mg", 0.9],
    [1101, "Manganese", "mg", 2.3],
    [1103, "Selenium", "µg", 55],
  ],
};

const literal = (value) => (value === undefined || value === null ? "null" : value);
const rows = [];
let order = 0;
for (const [category, nutrients] of Object.entries(groups)) {
  for (const [id, name, unit, min, max] of nutrients) {
    order += 10;
    rows.push(
      `  (${id}, '${name}', '${unit}', '${category}', ${order}, ${literal(min)}, ${literal(max)})`,
    );
  }
}

console.log(`insert into public.nutrients (id, name, unit, category, sort_order, default_min, default_max) values
${rows.join(",\n")};`);
