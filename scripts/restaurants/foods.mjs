// What five restaurants print for one serving, copied from their own nutrition guides.
// Everything not printed is worked out here: a part is a printed row minus another, and an
// unprinted weight is estimated from a plain food's calories per 100 g. That weight only decides
// how the serving is written in grams. One serving always comes out as printed.
//
// To update a guide: change its rows and date, run the test, then run build-sql.mjs.
import { convertUnit, fromServing } from "../../supabase/functions/_shared/nutrition.ts";

const ID = {
  kcal: "1008", fat: "1004", sat: "1258", trans: "1257", chol: "1253", sodium: "1093", potassium: "1092",
  carbs: "1005", fiber: "1079", sugar: "2000", protein: "1003",
};

// USDA foods already in the database, by FDC number. They lend vitamins and minerals only.
const PLAIN = {
  guacamole: "2709307", chicken: "171534", chickenThigh: "2706040", pilaf: "2709077", fries: "170698",
  doubleCheeseburger: "173319", cheeseburger: "170329", chickenSandwich: "170770", chickenRiceBowl: "173339",
  beanBurrito: "2708548", softTaco: "170763", ranch: "173592", steak: "171785", whiteRice: "168935",
  pintoBeans: "173796", corn: "168525", cheese: "170844", romaine: "169247", queso: "174068",
};

const minus = (a, b) =>
  // A guide rounds every row, so a small difference can land just under zero.
  Object.fromEntries(Object.keys(a).map((id) => [id, convertUnit(Math.max(a[id] - b[id], 0), 1)]));
const plus = (...parts) =>
  Object.fromEntries(Object.keys(parts[0]).map((id) => [id, convertUnit(parts.reduce((sum, part) => sum + part[id], 0), 1)]));

// Reads a printed row in the guide's own column order. "g" is the weight, "x" isn't used.
function guide({ brand, slug, published, url, columns }) {
  const names = columns.split(" ");
  const row = (...values) => {
    if (values.length !== names.length) throw new Error(`${brand}: ${values.join(",")} doesn't fit ${columns}`);
    const nutrients = {};
    names.forEach((name, i) => {
      if (ID[name] && values[i] !== null) nutrients[ID[name]] = values[i];
    });
    return { grams: names.includes("g") ? values[names.indexOf("g")] : null, nutrients, printed: values };
  };
  const foods = [];
  // `weight` is a printed or known weight. Without one, `density` is the plain food's kcal per 100 g.
  const food = (id, name, nutrients, { weight, density, micros = null, label = "1 serving", derived = false } = {}) => {
    const grams = weight ?? Math.round(nutrients[ID.kcal] / density * 100);
    foods.push({
      source_id: `${slug}-${id}`, name, brand, serving: nutrients, grams, derived,
      per_100g: fromServing(nutrients, grams),
      portions: [{ grams, label: weight ? label : `${label} (weight estimated)` }],
      micros: micros && PLAIN[micros], published, url,
    });
  };
  return { row, food, foods };
}

const bjs = guide({
  brand: "BJ's Restaurant & Brewhouse", slug: "bjs", published: "2026-06",
  url: "https://services1.bjsrestaurants.com/BJSS/images/BJsNutritionInfo.pdf",
  columns: "kcal x fat sat trans chol sodium carbs fiber sugar protein",
});
{
  const { row, food } = bjs;
  const fries = row(350, 175, 19, 4, 0, 0, 921, 40, 4, 0, 4).nutrients;
  const smash = row(1170, 608, 68, 22, 0, 152, 4426, 86, 7, 11, 48).nutrients;
  const classic = row(1220, 568, 63, 15, 0, 115, 2756, 116, 9, 17, 45).nutrients;
  const original = row(1120, 451, 50, 13, 0, 135, 2277, 110, 8, 15, 54).nutrients;
  const burger = { density: 282, micros: "doubleCheeseburger" };
  const sandwich = { density: 278, micros: "chickenSandwich" };
  food("grilled-chicken-add-on", "Grilled chicken, side or add-on", row(220, 55, 6, 1, 0, 99, 851, 0, 0, 0, 39).nutrients, { density: 172, micros: "chicken" });
  food("blackened-chicken-add-on", "Blackened chicken, side or add-on", row(230, 53, 6, 1, 0, 99, 1010, 3, 1, 0, 40).nutrients, { density: 180, micros: "chicken" });
  food("rice-pilaf-side", "Rice pilaf, side", row(230, 54, 6, 1, 0, 0, 621, 39, 1, 5, 5).nutrients, { density: 148.4, micros: "pilaf" });
  food("guacamole-add-on", "Guacamole, side or add-on", row(90, 70, 8, 1, 0, 0, 180, 5, 4, 1, 1).nutrients, { density: 155, micros: "guacamole" });
  food("steamed-broccoli-side", "Steamed broccoli, side", row(40, 4, 0, 0, 0, 0, 30, 6, 2, 2, 3).nutrients, { density: 35 });
  food("fries-side", "Fries, side", fries, { density: 312, micros: "fries" });
  food("smash-burger", "All-American Smash Burger, burger only", minus(smash, fries), { ...burger, derived: true });
  food("smash-burger-with-fries", "All-American Smash Burger with fries", smash, burger);
  food("classic-crispy-chicken-sandwich", "Classic Crispy Chicken Sandwich, sandwich only", minus(classic, fries), { ...sandwich, derived: true });
  food("classic-crispy-chicken-sandwich-with-fries", "Classic Crispy Chicken Sandwich with fries", classic, sandwich);
  food("original-crispy-chicken-sandwich-with-fries", "Original Crispy Chicken Sandwich with fries (Pizookie meal deal)", original, sandwich);
  food("mediterranean-chicken-bowl", "Enlightened Mediterranean Chicken Bowl", row(590, 216, 24, 4, 0, 106, 1449, 40, 3, 5, 50).nutrients, { density: 131.1, micros: "chickenRiceBowl", label: "1 bowl" });
  food("protein-bowl-blackened-chicken", "Brewhouse Protein Bowl with blackened chicken", row(710, 244, 27, 4, 0, 102, 3047, 60, 14, 13, 54).nutrients, { density: 140, label: "1 bowl" });
}

const delTaco = guide({
  brand: "Del Taco", slug: "del-taco", published: "2026-11",
  url: "https://deltaco.com/files/pdf/2026/nutritional-11-2026.pdf",
  columns: "g kcal fat sat trans chol sodium carbs fiber sugar protein",
});
for (const [id, name, values, micros, label] of [
  ["bean-cheese-burrito-red", "Bean & Cheese Burrito, red sauce", [280, 520, 10, 5, 0, 15, 1330, 79, 15, 1, 24], "beanBurrito", "1 burrito"],
  ["bean-cheese-burrito-green", "Bean & Cheese Burrito, green sauce", [280, 500, 10, 5, 0, 15, 1360, 80, 15, 1, 24], "beanBurrito", "1 burrito"],
  ["snack-taco-soft", "Snack Taco, soft", [67, 150, 6, 3, 0, 20, 330, 14, 1, 1, 7], "softTaco", "1 taco"],
]) {
  const { grams, nutrients } = delTaco.row(...values);
  delTaco.food(id, name, nutrients, { weight: grams, micros, label });
}

const jack = guide({
  brand: "Jack in the Box", slug: "jack-in-the-box", published: "2026",
  url: "https://cdn.sanity.io/files/j2jr32rk/content-production/5cbdb27f7f3cd5978732e01d566d4e11e064f0e4.pdf",
  columns: "g kcal x fat sat trans chol sodium potassium carbs fiber sugar protein",
});
for (const [id, name, values, micros, label] of [
  ["tacos", "Tacos, regular (2 tacos)", [162, 340, 170, 19, 6, 0.5, 25, 720, 360, 33, 5, 2, 12], "softTaco", "2 tacos"],
  ["jr-bacon-cheeseburger", "Jr. Bacon Cheeseburger", [130, 470, 280, 31, 9, 1, 45, 1000, 190, 30, 1, 5, 18], "cheeseburger", "1 burger"],
  ["jr-jumbo-jack", "Jr. Jumbo Jack", [151, 400, 230, 25, 6, 0.5, 30, 700, 210, 31, 1, 5, 14], "cheeseburger", "1 burger"],
  ["jumbo-jack", "Jumbo Jack", [216, 520, 300, 33, 10, 1.5, 60, 700, 370, 32, 2, 6, 23], "cheeseburger", "1 burger"],
  ["jumbo-jack-cheeseburger", "Jumbo Jack Cheeseburger", [238, 600, 360, 40, 14, 1.5, 80, 1110, 400, 33, 2, 6, 28], "cheeseburger", "1 burger"],
  ["buttermilk-ranch", "Buttermilk Ranch Dressing", [50, 250, 230, 26, 4.5, 0, 20, 380, 50, 4, 0, 1, 1], "ranch", "1 packet"],
  ["french-fries-small", "French Fries, small", [94, 300, 120, 14, 1, 0, 0, 540, 380, 40, 3, 0, 3], "fries", "1 small"],
  ["french-fries-medium", "French Fries, medium", [137, 430, 180, 20, 2, 0, 0, 780, 550, 58, 4, 0, 5], "fries", "1 medium"],
  ["curly-fries-medium", "Seasoned Curly Fries, medium", [130, 430, 220, 25, 2, 0, 0, 940, 530, 46, 4, 0, 5], "fries", "1 medium"],
]) {
  const { grams, nutrients } = jack.row(...values);
  jack.food(id, name, nutrients, { weight: grams, micros, label });
}

const inNOut = guide({
  brand: "In-N-Out", slug: "in-n-out", published: "2026-01",
  url: "https://www.in-n-out.com/docs/default-source/downloads/nutrition_info.pdf?sfvrsn=332aab37_36",
  columns: "g kcal x fat sat trans chol sodium carbs fiber sugar protein",
});
{
  const { row, food } = inNOut;
  const burgers = {
    hamburger: row(209, 360, 140, 16, 5, 0, 35, 670, 38, 2, 8, 16),
    noSpread: row(202, 300, 90, 10, 4, 0, 35, 610, 38, 2, 9, 16),
    cheeseburger: row(229, 430, 190, 21, 8, 0, 55, 1080, 40, 2, 9, 20),
    doubleDouble: row(287, 610, 310, 34, 15, 0, 110, 1670, 42, 2, 9, 34),
    proteinStyle: row(289, 460, 290, 32, 15, 0, 110, 1390, 12, 2, 7, 30),
  };
  const { hamburger, noSpread, cheeseburger, doubleDouble, proteinStyle } = burgers;
  // Bigger burgers aren't in the guide, so they're the Double-Double plus the difference its own
  // rows give for a patty and for the spread.
  const less = (a, b) => ({ grams: a.grams - b.grams, nutrients: minus(a.nutrients, b.nutrients) });
  const slice = less(cheeseburger, hamburger);
  const patty = less(less(doubleDouble, cheeseburger), slice);
  const spread = less(hamburger, noSpread);
  const build = (...parts) => ({ grams: parts.reduce((sum, part) => sum + part.grams, 0), nutrients: plus(...parts.map((part) => part.nutrients)) });
  const fourByTwo = build(doubleDouble, patty, patty);

  const printed = (id, name, item, micros) => food(id, name, item.nutrients, { weight: item.grams, micros, label: "1 burger" });
  printed("hamburger", "Hamburger", hamburger, "cheeseburger");
  printed("cheeseburger", "Cheeseburger", cheeseburger, "cheeseburger");
  printed("double-double", "Double-Double", doubleDouble, "doubleCheeseburger");
  printed("double-double-protein-style", "Double-Double, Protein Style", proteinStyle, null);
  food("4x2", "4x2 burger (4 patties, 2 slices of cheese)", fourByTwo.nutrients, { weight: fourByTwo.grams, micros: "doubleCheeseburger", label: "1 burger", derived: true });
  // The guide prints no weight with the spread and grilled onions, so this one is an estimate.
  food("4x2-animal-style", "4x2 Animal Style burger", build(fourByTwo, spread).nutrients, { weight: 440, micros: "doubleCheeseburger", label: "1 burger (weight estimated)", derived: true });
  const fries = row(125, 360, 140, 15, 1.5, 0, 0, 150, 49, 6, 0, 6);
  food("french-fries", "French Fries", fries.nutrients, { weight: fries.grams, micros: "fries", label: "1 order" });
  // Shakes are sold by volume, 15 fl oz, so the weight is estimated from a plain shake's.
  for (const [id, name, values] of [
    ["chocolate-shake", "Chocolate Shake", [null, 610, 270, 30, 19, 1, 110, 370, 74, 0, 61, 16]],
    ["vanilla-shake", "Vanilla Shake", [null, 590, 280, 31, 20, 1, 115, 360, 66, 0, 55, 16]],
    ["strawberry-shake", "Strawberry Shake", [null, 610, 270, 30, 19, 1, 110, 350, 74, 0, 63, 15]],
  ]) food(id, name, row(...values).nutrients, { density: 148, label: "1 shake" });
}

const chipotle = guide({
  brand: "Chipotle", slug: "chipotle", published: "2022-07",
  url: "https://chipotle.com/content/dam/chipotle/menu/nutrition/paper-menu-standard-no-pricing120221-us.pdf",
  columns: "g kcal x fat sat trans chol sodium carbs fiber sugar protein",
});
{
  const OZ = { 1: 28, 2: 57, 4: 113 };
  // Null where the guide prints "<1", because the real number isn't known.
  const rows = {
    whiteRice: ["white-rice", "White rice, cilantro-lime", [OZ[4], 210, 35, 4, 0.5, 0, 0, 350, 40, 1, 0, 4], "whiteRice"],
    brownRice: ["brown-rice", "Brown rice, cilantro-lime", [OZ[4], 210, 50, 6, 1, 0, 0, 190, 36, 2, 0, 4]],
    blackBeans: ["black-beans", "Black beans", [OZ[4], 130, 15, 1.5, 0, 0, 0, 210, 22, 7, 2, 8]],
    pintoBeans: ["pinto-beans", "Pinto beans", [OZ[4], 130, 10, 1.5, 0, 0, 0, 210, 21, 8, 1, 8], "pintoBeans"],
    veggies: ["fajita-veggies", "Fajita veggies", [OZ[2], 20, 0, 0, 0, 0, 0, 150, 5, 1, 2, 1]],
    barbacoa: ["barbacoa", "Barbacoa", [OZ[4], 170, 60, 7, 2.5, 0, 65, 530, 2, 1, 0, 24]],
    chicken: ["chicken", "Chicken", [OZ[4], 180, 60, 7, 3, 0, 125, 310, 0, 0, 0, 32], "chickenThigh"],
    carnitas: ["carnitas", "Carnitas", [OZ[4], 210, 120, 12, 7, 0, 65, 450, 0, 0, 0, 23]],
    steak: ["steak", "Steak", [OZ[4], 150, 60, 6, 2.5, 0, 80, 330, 1, 1, 0, 21], "steak"],
    sofritas: ["sofritas", "Sofritas", [OZ[4], 150, 80, 10, 1.5, 0, 0, 560, 9, 3, 5, 8]],
    tomatoSalsa: ["fresh-tomato-salsa", "Fresh tomato salsa (pico de gallo)", [OZ[4], 25, 0, 0, 0, 0, 0, 550, 4, 1, 1, 0]],
    corn: ["corn-salsa", "Roasted chili-corn salsa", [OZ[4], 80, 15, 1.5, 0, 0, 0, 330, 16, 3, 4, 3], "corn"],
    greenSalsa: ["green-salsa", "Tomatillo-green chili salsa", [OZ[2], 15, 5, 0, 0, 0, 0, 260, 4, 0, 2, 0]],
    redSalsa: ["red-salsa", "Tomatillo-red chili salsa", [OZ[2], 30, 5, 0, 0, 0, 0, 500, 4, 1, 0, 0]],
    cheese: ["cheese", "Cheese, shredded", [OZ[1], 110, 70, 8, 5, 0, 30, 190, 1, 0, 0, 6], "cheese"],
    sourCream: ["sour-cream", "Sour cream", [OZ[2], 110, 90, 9, 7, 0, 40, 30, 2, 0, 2, 2]],
    guacamole: ["guacamole", "Guacamole", [OZ[4], 230, 190, 22, 3.5, 0, 0, 370, 8, 6, 1, 2], "guacamole"],
    quesoSide: ["queso-side", "Queso blanco, side", [OZ[4], 240, 170, 18, 12, 1, 60, 490, 7, 0, 2, 10], "queso"],
    queso: ["queso-topping", "Queso blanco, on an entree", [OZ[2], 120, 80, 9, 6, 0, 30, 250, 4, 0, 1, 5], "queso"],
    romaine: ["romaine-lettuce", "Romaine lettuce", [OZ[1], 5, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0], "romaine"],
  };
  const printed = {};
  for (const [key, [id, name, values, micros]] of Object.entries(rows)) {
    const { grams, nutrients } = chipotle.row(...values);
    printed[key] = { grams, nutrients };
    chipotle.food(id, name, nutrients, { weight: grams, micros });
  }
  chipotle.food("flour-tortilla-burrito", "Flour tortilla, burrito size", chipotle.row(null, 320, 80, 9, 0.5, 0, 0, 600, 50, 3, 0, 8).nutrients, { density: 306, label: "1 tortilla" });
  chipotle.food("flour-tortilla-taco", "Flour tortilla, taco size", chipotle.row(null, 80, 25, 2.5, 0, 0, 0, 160, 13, null, 0, 2).nutrients, { density: 306, label: "1 tortilla" });
  chipotle.food("crispy-corn-tortilla", "Crispy corn tortilla", chipotle.row(null, 70, 25, 3, 0, 0, 0, 0, 10, 1, 0, 1).nutrients, { density: 480, label: "1 tortilla" });

  // A typical order, for "a Chipotle bowl" with nothing else said. Change it to yours.
  const typical = [printed.whiteRice, printed.blackBeans, printed.chicken, printed.tomatoSalsa, printed.cheese, printed.romaine];
  chipotle.food("typical-bowl", "Chipotle bowl, typical order (white rice, black beans, chicken, fresh tomato salsa, cheese, lettuce)",
    plus(...typical.map((part) => part.nutrients)), { weight: typical.reduce((sum, part) => sum + part.grams, 0), label: "1 bowl", derived: true });
}

export const FOODS = [bjs, delTaco, jack, inNOut, chipotle].flatMap((place) => place.foods);
