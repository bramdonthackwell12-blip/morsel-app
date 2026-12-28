import { expect, type Page, test } from "@playwright/test";

async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  (page as Page & { errors?: string[] }).errors = errors;
});

test.afterEach(async ({ page }) => {
  expect((page as Page & { errors?: string[] }).errors).toEqual([]);
});

test("Today shows calories, macros and waiting entries", async ({ page }) => {
  await expect(page.getByText("calories", { exact: true })).toBeVisible();
  await expect(page.getByText("Protein", { exact: true })).toBeVisible();
  await expect(page.getByText("Net carbs", { exact: true })).toBeVisible();
  await expect(page.getByText(/\/ 200 g/)).toBeVisible();
  await expect(page.getByText("Waiting to be analyzed")).toBeVisible();
  await expect(page.getByText("Not in your totals yet.")).toBeVisible();
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/today-${test.info().project.name}.png`, fullPage: true });
});

test("the calorie ring fills to the share eaten", async ({ page }) => {
  const ring = page.getByRole("img", { name: /calories$/ });
  await expect(ring).toHaveAttribute("aria-label", /^[\d,]+ of [\d,]+ calories$/);
  const [eaten, target] = (await ring.getAttribute("aria-label"))!
    .match(/[\d,]+/g)!.map((n) => Number(n.replaceAll(",", "")));
  // The ring animates in, so this waits for it to settle.
  await expect.poll(() => ring.locator("circle").last().evaluate((el) => {
    const total = Number(el.getAttribute("stroke-dasharray"));
    return 1 - parseFloat(getComputedStyle(el).strokeDashoffset) / total;
  })).toBeCloseTo(eaten / target, 2);
});

test("logging adds a waiting entry and closes the sheet", async ({ page }) => {
  await page.getByRole("button", { name: "Log food" }).tap();
  const box = page.getByPlaceholder(/Two eggs/);
  await expect(box).toBeFocused();

  const fontSize = await box.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);

  await box.fill("a banana and black coffee");
  await page.screenshot({ path: `test-results/log-${test.info().project.name}.png` });
  await page.getByRole("button", { name: "Log it" }).tap();

  await expect(page.getByRole("dialog")).toBeHidden();
  const card = page.locator("div.bg-primary-soft", { hasText: "a banana and black coffee" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Waiting to be analyzed");
});

test("an empty entry can't be logged", async ({ page }) => {
  await page.getByRole("button", { name: "Log food" }).tap();
  await expect(page.getByRole("button", { name: "Log it" })).toBeDisabled();
});

test("a waiting entry can be edited and cancelled", async ({ page }) => {
  await page.getByRole("button", { name: "Log food" }).tap();
  await page.getByPlaceholder(/Two eggs/).fill("mistyped entry");
  await page.getByRole("button", { name: "Log it" }).tap();

  await page.locator("div.bg-primary-soft", { hasText: "mistyped entry" })
    .getByRole("button", { name: "Edit" }).tap();
  await page.getByLabel("Edit entry").fill("corrected entry");
  await page.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByText("corrected entry")).toBeVisible();

  await page.locator("div.bg-primary-soft", { hasText: "corrected entry" })
    .getByRole("button", { name: "Cancel entry" }).tap();
  await expect(page.getByText("corrected entry")).toBeHidden();
});

test("Process now reports back", async ({ page }) => {
  await page.getByRole("button", { name: "Process now" }).tap();
  await expect(page.getByText("Started. Results appear here shortly.")).toBeVisible();
});

test("an entry shows its source and assumption", async ({ page }) => {
  await page.getByRole("button", { name: /Sourdough toast/ }).tap();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("USDA database")).toBeVisible();
  await expect(sheet.getByText("Assumed: 1 slice is about 50 g")).toBeVisible();
  // Calories come first, and Delete last.
  await expect(sheet.locator("dd").first()).toHaveText(/^\d+$/);
  const top = async (name: string) => (await sheet.getByText(name, { exact: true }).boundingBox())!.y;
  expect(await top("Calories")).toBeLessThan(await top("Amount"));
  expect(await top("Nutrition")).toBeLessThan(await top("Delete entry"));
  await expect(sheet.getByText("Calcium")).toBeHidden();
  await sheet.getByText("Minerals").tap();
  await expect(sheet.locator("li", { hasText: "Calcium" })).toContainText("120 mg");
  await page.screenshot({ path: `test-results/entry-${test.info().project.name}.png` });
  await sheet.getByRole("button", { name: "Close" }).last().tap();
  await expect(sheet).toBeHidden();
});

test("an entry can be deleted after a confirmation", async ({ page }) => {
  await page.getByRole("button", { name: /Sourdough toast/ }).tap();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Delete entry" }).tap();
  await sheet.getByRole("button", { name: "Keep it" }).tap();
  await expect(sheet.getByRole("button", { name: "Delete entry" })).toBeVisible();

  await sheet.getByRole("button", { name: "Delete entry" }).tap();
  await page.screenshot({ path: `test-results/delete-${test.info().project.name}.png` });
  await sheet.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: /Sourdough toast/ })).toBeHidden();
});

test("changing an entry's amount rescales it", async ({ page }) => {
  await page.getByRole("button", { name: /Sourdough toast/ }).tap();
  const sheet = page.getByRole("dialog");
  const energy = sheet.locator("dd").first();
  const before = Number((await energy.textContent())!.replace(/[^\d.]/g, ""));

  await sheet.getByRole("button", { name: "Change amount" }).tap();
  const box = sheet.getByLabel("Amount in grams");
  await expect(box).toHaveValue("50");
  await box.fill("100");
  await expect(sheet.getByText(/about [\d,]+ kcal/)).toBeVisible();
  await sheet.getByRole("button", { name: "Save" }).tap();

  await expect(sheet.getByText("100 g", { exact: true })).toBeVisible();
  await expect(sheet.getByText(/^Assumed:/)).toBeHidden();
  const after = Number((await energy.textContent())!.replace(/[^\d.]/g, ""));
  expect(after).toBeCloseTo(before * 2, 0);
  await page.screenshot({ path: `test-results/amount-${test.info().project.name}.png` });
});

test("an amount over 5,000 g can't be saved", async ({ page }) => {
  await page.getByRole("button", { name: /Sourdough toast/ }).tap();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Change amount" }).tap();
  await sheet.getByLabel("Amount in grams").fill("9000");
  await expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("sheets have an outlined Close button", async ({ page }) => {
  await page.getByRole("button", { name: /Sourdough toast/ }).tap();
  const close = page.getByRole("dialog").getByRole("button", { name: "Close" }).last();
  const border = await close.evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(parseFloat(border)).toBeGreaterThanOrEqual(2);
});

test("a menu-based entry says where its vitamins and minerals came from", async ({ page }) => {
  await page.getByRole("button", { name: /Chicken burrito bowl/ }).first().tap();
  await expect(page.getByRole("dialog").getByText(/filled in from USDA's Burrito bowl, chicken/)).toBeVisible();
});

test("an imported day lists the foods logged that day", async ({ page }) => {
  await page.getByRole("button", { name: "Previous day" }).tap();
  await page.getByRole("button", { name: /Imported day total/ }).tap();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Foods logged that day")).toBeVisible();
  await expect(sheet.getByText("Lentil soup")).toBeVisible();
  await expect(sheet.getByText("1.50 cups")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Change amount" })).toBeHidden();
  await page.screenshot({ path: `test-results/imported-${test.info().project.name}.png` });
});

test("the date moves back but not past today", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous day" }).tap();
  await expect(page.getByRole("heading", { name: "Yesterday" })).toBeVisible();
  await page.getByRole("button", { name: "Next day" }).tap();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
});

for (const range of ["Day", "Week", "Month", "Year"]) {
  test(`Trends draws the ${range} view`, async ({ page }) => {
    await page.getByRole("button", { name: "Trends" }).tap();
    await page.getByRole("tab", { name: range }).tap();
    await expect(page.getByRole("heading", { name: "Calories" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Macros" })).toBeVisible();
    await expect(page.locator(".recharts-bar-rectangle").first()).toBeVisible();
    await expect(page.getByText(/^Averaging/)).toBeVisible();
    await expectNoSideScroll(page);
    await page.screenshot({ path: `test-results/trends-${range}-${test.info().project.name}.png`, fullPage: true });
  });
}

test("bars are drawn to the height of their real value", async ({ page }) => {
  await page.getByRole("button", { name: "Trends" }).tap();
  await page.getByRole("tab", { name: "Year" }).tap();

  await page.getByText("View as a table").tap();
  const firstKcal = await page.locator("tbody tr").last().locator("td").first().textContent();
  const kcal = Number(firstKcal!.replaceAll(",", ""));

  // Reads the scale off the first chart's own axis labels, then converts the bar back to a value.
  const { barHeight, ticks } = await page.evaluate(() => {
    const chart = document.querySelector(".recharts-surface")!;
    const bar = chart.querySelector(".recharts-bar-rectangle path") as SVGGraphicsElement;
    const labels = chart.querySelectorAll(".recharts-yAxis-tick-labels text");
    return {
      barHeight: bar.getBBox().height,
      ticks: [...labels].map((label) => ({
        value: Number(label.textContent),
        y: Number(label.getAttribute("y")),
      })),
    };
  });
  const [bottom, next] = ticks;
  const pixelsPerUnit = (bottom.y - next.y) / (next.value - bottom.value);

  expect(Math.abs(barHeight / pixelsPerUnit - kcal) / kcal).toBeLessThan(0.02);
});

test("the calorie target stays visible when it's above every bar", async ({ page }) => {
  await page.getByRole("button", { name: "Trends" }).tap();
  // A flat line has no height, so it never counts as visible. It has to be inside the chart.
  const line = page.locator(".recharts-reference-line line").first();
  await expect(line).toBeAttached();
  expect(Number(await line.getAttribute("y1"))).toBeGreaterThan(0);
  // Its name is in the key, where it can't land on a bar.
  await expect(page.getByLabel("Chart key")).toContainText("Target 2,200");
  await expect(page.locator(".recharts-label", { hasText: "Target" })).toHaveCount(0);
});

test("Trends has a table view", async ({ page }) => {
  await page.getByRole("button", { name: "Trends" }).tap();
  await page.getByText("View as a table").tap();
  await expect(page.getByRole("columnheader", { name: "kcal" })).toBeVisible();
});

test("Nutrients shows coverage instead of pretending to know", async ({ page }) => {
  await page.getByRole("button", { name: "Nutrients" }).tap();
  await expect(page.getByRole("tab", { name: "7 days" })).toHaveAttribute("aria-selected", "true");
  const all = page.getByRole("region", { name: "All nutrients" });
  await expect(all.getByText("Vitamin C")).toBeHidden();
  await all.getByText("Vitamins", { exact: true }).tap();
  await expect(all.getByRole("button", { name: /^Vitamin C/ })).toContainText("No data for these foods");
  await all.getByText("Minerals", { exact: true }).tap();
  await expect(all.getByRole("button", { name: /^Iron/ })).toContainText("so it may read low");
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/nutrients-${test.info().project.name}.png`, fullPage: true });
});

test("a nutrient opens the foods that supplied it", async ({ page }) => {
  await page.getByRole("button", { name: "Nutrients" }).tap();
  await page.getByRole("tab", { name: "30 days" }).tap();
  await page.getByText("Protein and amino acids").tap();
  await page.getByRole("button", { name: /^Protein/ }).tap();
  await expect(page.getByRole("dialog", { name: "Protein sources" })).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Chicken burrito bowl")).toBeVisible();
});

test("More shows processing status", async ({ page }) => {
  await page.getByRole("button", { name: "More" }).tap();
  await expect(page.getByText("Finished, 42 min ago")).toBeVisible();
  await expect(page.getByText("demo@morsel.test")).toBeVisible();
});

test("More makes a Shortcut token and shows the setup steps", async ({ page }) => {
  await page.getByRole("button", { name: "More" }).tap();
  await page.getByRole("button", { name: "Make Shortcut token" }).tap();
  await expect(page.getByLabel("Shortcut URL")).toHaveValue(/ingest\?reply=text$/);
  await expect(page.getByLabel("Authorization header")).toHaveValue(/^Bearer demo0+$/);
  const fontSize = await page.getByLabel("Authorization header")
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/shortcut-${test.info().project.name}.png`, fullPage: true });
});

test("a stray tap outside the Log sheet keeps what was typed", async ({ page }) => {
  await page.getByRole("button", { name: "Log food" }).tap();
  await page.getByPlaceholder(/Two eggs/).fill("chicken burrito bowl with extra rice");
  // The dimmed area above the sheet.
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().tap({ position: { x: 20, y: 20 } });
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByRole("button", { name: "Log food" }).tap();
  await expect(page.getByPlaceholder(/Two eggs/)).toHaveValue("chicken burrito bowl with extra rice");

  // It survives the app being closed and reopened too.
  await page.reload();
  await page.getByRole("button", { name: "Log food" }).tap();
  await expect(page.getByPlaceholder(/Two eggs/)).toHaveValue("chicken burrito bowl with extra rice");

  // Once it's logged, the next entry starts empty.
  await page.getByRole("button", { name: "Log it" }).tap();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Log food" }).tap();
  await expect(page.getByPlaceholder(/Two eggs/)).toHaveValue("");
});

test("the page behind a sheet doesn't scroll", async ({ page }) => {
  const overflow = () => page.evaluate(() => getComputedStyle(document.body).overflow);
  await page.getByRole("button", { name: "Log food" }).tap();
  expect(await overflow()).toBe("hidden");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().tap();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await overflow()).toBe("visible");
});

test("a day with nothing logged keeps its place in Trends", async ({ page }) => {
  await page.getByRole("button", { name: "Trends" }).tap();
  await expect(page.locator(".recharts-bar-rectangle").first()).toBeVisible();
  await page.getByText("View as a table").tap();

  // The demo skips a day now and then. It shows as a row of dashes and an empty slot, so
  // there are more days on the axis than bars.
  const days = await page.locator("tbody tr").count();
  const bars = await page.locator(".recharts-surface").first().locator(".recharts-bar-rectangle path").count();
  expect(days).toBeGreaterThan(bars);
  await expect(page.locator("tbody tr", { hasText: "–" }).first()).toBeVisible();
  await page.screenshot({ path: `test-results/trends-gap-${test.info().project.name}.png`, fullPage: true });
});

async function openMeal(page: Page, name: string) {
  await page.getByRole("button", { name: "More" }).tap();
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).tap();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("a saved meal shows its foods and totals", async ({ page }) => {
  await page.getByRole("button", { name: "More" }).tap();
  await expect(page.getByRole("heading", { name: "My meals" })).toBeVisible();
  // 330 + 325 + 81.6 + 84 kcal
  await expect(page.getByRole("button", { name: /^Chicken bowl/ })).toContainText("869 kcal");

  const sheet = await openMeal(page, "Chicken bowl");
  await expect(sheet.getByText("1 package (250 g)")).toBeVisible();
  await expect(sheet.getByText("Calories", { exact: true })).toBeVisible();
  await expect(sheet.locator("dd").first()).toHaveText("869");
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/meal-${test.info().project.name}.png` });
});

test("Log it puts a saved meal on Today as one line, and it can be deleted there", async ({ page }) => {
  const sheet = await openMeal(page, "Chicken bowl");
  await sheet.getByRole("button", { name: "Dinner" }).tap();
  const half = sheet.getByRole("button", { name: "½ serving", exact: true });
  await half.tap();
  await expect(half).toHaveAttribute("aria-pressed", "true");
  await sheet.getByRole("button", { name: "Log it" }).tap();
  await expect(sheet.getByRole("status")).toHaveText("Logged ½ serving to dinner today.");
  await sheet.getByRole("button", { name: "Close" }).last().tap();

  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  const dinner = page.locator("section", { has: page.getByRole("heading", { name: "Dinner" }) });
  const group = dinner.getByRole("button", { name: /^Chicken bowl/ });
  await expect(group).toContainText("4 foods · ½ serving");
  await expect(group).toContainText("435");
  await expect(dinner.getByRole("heading").locator("..")).toContainText("kcal");
  await expect(dinner.getByText("Brown rice")).toBeHidden();

  await group.tap();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(dinner.getByRole("button", { name: /^Brown rice/ })).toContainText("125 g");
  await page.screenshot({ path: `test-results/meal-today-${test.info().project.name}.png`, fullPage: true });

  await dinner.getByRole("button", { name: "Delete Chicken bowl" }).tap();
  await expect(dinner.getByText("Delete Chicken bowl and its 4 foods from this day? Your saved meal stays.")).toBeVisible();
  await dinner.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(page.getByRole("button", { name: /^Chicken bowl/ })).toBeHidden();
});

test("a saved meal's foods can be changed, removed and added", async ({ page }) => {
  const sheet = await openMeal(page, "Chicken bowl");
  await sheet.getByRole("button", { name: /^Brown rice/ }).tap();
  await sheet.getByLabel("Amount in grams").fill("300");
  await expect(sheet.getByText("g · about 369 kcal")).toBeVisible();
  await sheet.getByRole("button", { name: "Save" }).tap();
  await expect(sheet.getByRole("button", { name: /^Brown rice/ })).toContainText("300 g");
  await expect(sheet.locator("dd").first()).toHaveText("931");

  await sheet.getByRole("button", { name: /^Cheddar/ }).tap();
  await sheet.getByRole("button", { name: "Remove" }).tap();
  await expect(sheet.getByRole("button", { name: /^Cheddar/ })).toBeHidden();

  await sheet.getByRole("button", { name: "Add a food" }).tap();
  await sheet.getByLabel("Search your foods").fill("humm");
  await sheet.getByRole("button", { name: /^Hummus/ }).tap();
  await expect(sheet.getByLabel("Amount in grams")).toHaveValue("60");
  await sheet.getByRole("button", { name: "Add to Chicken bowl" }).tap();
  await expect(sheet.getByRole("button", { name: /^Hummus/ })).toContainText("60 g");
});

test("the last food in a saved meal can't be removed", async ({ page }) => {
  const sheet = await openMeal(page, "Protein plate");
  for (const food of ["Roasted potatoes", "Hummus"]) {
    await sheet.getByRole("button", { name: new RegExp(`^${food}`) }).tap();
    await sheet.getByRole("button", { name: "Remove" }).tap();
  }
  await sheet.getByRole("button", { name: /^Grilled chicken/ }).tap();
  await expect(sheet.getByRole("button", { name: "Remove" })).toBeHidden();
  await expect(sheet.getByText("A meal needs at least one food.", { exact: false })).toBeVisible();
});

test("a saved meal can be renamed and deleted", async ({ page }) => {
  const sheet = await openMeal(page, "Protein plate");
  await sheet.getByRole("button", { name: "Rename" }).tap();
  await sheet.getByLabel("Name").fill("Chicken bowl");
  await sheet.getByRole("button", { name: "Save" }).tap();
  await expect(sheet.getByText("You already have a meal called Chicken bowl.")).toBeVisible();

  await sheet.getByLabel("Name").fill("Dinner plate");
  await sheet.getByRole("button", { name: "Save" }).tap();
  const renamed = page.getByRole("dialog", { name: "Dinner plate" });
  await expect(renamed.getByRole("heading", { name: "Dinner plate" })).toBeVisible();

  await renamed.getByRole("button", { name: "Delete meal" }).tap();
  await expect(renamed.getByText("Days you've already logged it keep their foods.", { exact: false })).toBeVisible();
  await renamed.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: /^Dinner plate/ })).toBeHidden();
  await expect(page.getByRole("button", { name: /^Chicken bowl/ })).toBeVisible();
});

// Goes back to the last day that counts, or the last one that doesn't.
async function pastDay(page: Page, button: "Leave out" | "Count it") {
  const averages = page.getByRole("region", { name: "Averages" });
  for (let i = 0; i < 9; i++) {
    await page.getByRole("button", { name: "Previous day" }).tap();
    // The demo leaves a day empty now and then, and an empty day has nothing to average.
    await expect(averages.or(page.getByText("Nothing logged.", { exact: false }))).toBeVisible();
    if (await averages.getByRole("button", { name: button }).isVisible()) return averages;
  }
  throw new Error(`no past day offers ${button}`);
}

test("finished days work themselves out, and can be changed", async ({ page }) => {
  // Nothing to tap today.
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(page.getByText("Scrambled eggs").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Averages" })).toBeHidden();

  const averages = await pastDay(page, "Count it");
  await expect(averages).toContainText("Looks unfinished, so your averages skip it.");
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/unfinished-${test.info().project.name}.png`, fullPage: true });

  await averages.getByRole("button", { name: "Count it" }).tap();
  await expect(averages).toContainText("Counts in your averages.");
  await averages.getByRole("button", { name: "Leave out" }).tap();
  await expect(averages).toContainText("Looks unfinished");
});

test("Trends averages finished days, and says which are left out", async ({ page }) => {
  const readAverage = async () => {
    const text = (await page.getByText(/^Averaging/).textContent())!;
    const [, kcal, days] = text.match(/Averaging ([\d,]+) a day, over (\d+) finished days?/)!;
    return { kcal: Number(kcal.replaceAll(",", "")), days: Number(days) };
  };
  await page.getByRole("button", { name: "Trends" }).tap();
  await expect(page.getByText(/unfinished days? (is|are) left out\./)).toBeVisible();
  await expect(page.getByLabel("Chart key")).toBeVisible();
  const before = await readAverage();

  // The average is of the finished days in the table, worked out here from its rows.
  await page.getByText("View as a table").tap();
  const rows = await page.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => ({ title: tr.querySelector("th")!.textContent!, kcal: tr.querySelector("td")!.textContent! }))
  );
  const done = rows.filter((row) => !row.title.includes("Unfinished") && row.kcal !== "–")
    .map((row) => Number(row.kcal.replaceAll(",", "")));
  expect(done.length).toBe(before.days);
  expect(rows.some((row) => row.title.includes("Unfinished"))).toBe(true);
  expect(Math.abs(done.reduce((a, b) => a + b, 0) / done.length - before.kcal)).toBeLessThanOrEqual(1);

  // Counting a day that was left out brings it in.
  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  const averages = await pastDay(page, "Count it");
  await averages.getByRole("button", { name: "Count it" }).tap();
  await expect(averages).toContainText("Counts in your averages.");
  await page.getByRole("button", { name: "Trends" }).tap();
  await expect.poll(async () => (await readAverage()).days).toBe(before.days + 1);
});

test("Nutrients says which days its averages cover", async ({ page }) => {
  await page.getByRole("button", { name: "Nutrients" }).tap();
  await page.getByRole("tab", { name: "7 days" }).tap();
  await expect(page.getByText(/^Daily averages, over \d+ finished days?/)).toBeVisible();
});

test("without a signal a log is kept on the phone, then sends by itself", async ({ page, context }) => {
  await context.setOffline(true);
  await expect(page.getByText("No signal.")).toBeVisible();
  await page.getByRole("button", { name: "Log food" }).tap();
  await page.getByPlaceholder(/Two eggs/).fill("trail mix on the train");
  await page.getByRole("button", { name: "Log it" }).tap();
  await expect(page.getByRole("dialog")).toBeHidden();

  const card = page.locator("div.bg-primary-soft", { hasText: "trail mix on the train" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Saved on this phone");
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/no-signal-${test.info().project.name}.png`, fullPage: true });

  await context.setOffline(false);
  await expect(page.getByText("No signal.")).toBeHidden();
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Waiting to be analyzed");
  expect(await page.evaluate(() => localStorage.getItem("morsel.outbox"))).toBe("[]");
});

test("a log kept on the phone can be cancelled", async ({ page, context }) => {
  await context.setOffline(true);
  await page.getByRole("button", { name: "Log food" }).tap();
  await page.getByPlaceholder(/Two eggs/).fill("said by mistake");
  await page.getByRole("button", { name: "Log it" }).tap();
  const card = page.locator("div.bg-primary-soft", { hasText: "said by mistake" });
  await card.getByRole("button", { name: "Cancel entry" }).tap();
  await expect(card).toBeHidden();
  await context.setOffline(false);
  await expect(card).toBeHidden();
});

test("Today says when Claude isn't answering, and shows a log held up on another day", async ({ page }) => {
  await page.goto("/?demo=stuck");
  await expect(page.getByText("Claude isn't answering right now.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try now" })).toBeVisible();
  await expect(page.getByText(/^Claude didn't answer, 9 min ago/)).toBeVisible();
  await expect(page.getByText("Last analyzed", { exact: false })).toBeHidden();

  await expect(page.getByText("1 log is held up.")).toBeVisible();
  await expect(page.getByText("It's from yesterday.")).toBeVisible();
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/stuck-${test.info().project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: "Show it" }).tap();
  await expect(page.getByRole("heading", { name: "Yesterday" })).toBeVisible();
  await expect(page.getByText("a bowl of chili with crackers")).toBeVisible();
  await expect(page.getByText("1 log is held up.")).toBeHidden();
});

test("notifications are offered once, and More can turn them off", async ({ page }) => {
  const offer = page.getByRole("region", { name: "Notifications" });
  await expect(offer).toContainText("only when a day looks short");
  await page.screenshot({ path: `test-results/offer-${test.info().project.name}.png`, fullPage: true });
  await offer.getByRole("button", { name: "Turn on" }).tap();
  await expect(offer).toBeHidden();

  await page.getByRole("button", { name: "More" }).tap();
  const settings = page.getByRole("region", { name: "Notifications" });
  await expect(settings).toContainText("On. Morsel asks around 10 pm");
  await settings.getByRole("button", { name: "Turn off" }).tap();
  await expect(settings).toContainText("Off.");

  // Turning the offer down is remembered.
  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  await offer.getByRole("button", { name: "No thanks" }).tap();
  await expect(offer).toBeHidden();
  await page.reload();
  await expect(page.getByText("Scrambled eggs").first()).toBeVisible();
  await expect(offer).toBeHidden();
});

test("the evening notification opens the Log sheet", async ({ page }) => {
  await page.goto("/?log=1");
  await expect(page.getByRole("dialog", { name: "Log food" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("the weekly review waits on Today until it's opened, then stays on Trends", async ({ page }) => {
  const card = page.getByRole("button", { name: /Your week is ready/ });
  await expect(card).toContainText("Sodium averaged 3,420 mg a day");
  await page.screenshot({ path: `test-results/review-card-${test.info().project.name}.png` });
  await card.tap();

  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Sodium averaged 3,420 mg a day, 149% of the limit")).toBeVisible();
  await expect(sheet.getByRole("listitem").first()).toContainText("The chicken burrito bowl gave 31%");
  await expect(sheet.getByRole("region", { name: "One thing to try" })).toContainText("half the cheese");
  await expect(sheet.getByRole("row", { name: /^Calories/ })).toHaveText("Calories2,0402,2001,890");
  await expect(sheet.getByRole("row", { name: /^Protein/ })).toHaveText("Protein146 g150 g131 g");
  await expect(sheet.getByText("Averages over 4 finished days. Left out: Thu, Sat and Sun. Usual is 13 finished days from the 4 weeks before.")).toBeVisible();
  await expectNoSideScroll(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `test-results/review-${test.info().project.name}.png` });

  // An older week opens in its place, at the top.
  await sheet.getByRole("region", { name: "Other weeks" }).getByRole("button").tap();
  await expect(sheet.getByText("Protein averaged 151 g a day, right on target").first()).toBeInViewport();
  await expect(sheet.getByRole("region", { name: "Other weeks" })).toContainText("Sodium averaged 3,420");
  await sheet.getByRole("button", { name: "Close" }).last().tap();

  await expect(page.getByText("Scrambled eggs").first()).toBeVisible();
  await expect(card).toBeHidden();
  await page.reload();
  await expect(page.getByText("Scrambled eggs").first()).toBeVisible();
  await expect(card).toBeHidden();
  await page.getByRole("button", { name: "Trends" }).tap();
  await page.getByRole("button", { name: /^Weekly review, / }).tap();
  await expect(page.getByRole("dialog").getByText("Sodium averaged 3,420 mg a day, 149% of the limit")).toBeVisible();
});

test("the weekly notification opens the review", async ({ page }) => {
  await page.goto("/?review=1");
  await expect(page.getByRole("dialog").getByText("Sodium averaged 3,420 mg a day, 149% of the limit")).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  // Tapped while Morsel is already open.
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().tap();
  await page.evaluate(() => navigator.serviceWorker?.dispatchEvent(new MessageEvent("message", { data: { type: "open", url: "/?review=1" } })));
  if (await page.evaluate(() => "serviceWorker" in navigator)) {
    await expect(page.getByRole("dialog").getByText("One thing to try")).toBeVisible();
  }
});

test("nothing asks to be checked", async ({ page }) => {
  for (let i = 0; i < 8; i++) {
    await expect(page.getByText("calories", { exact: true })).toBeVisible();
    await expect(page.getByText("Check this")).toHaveCount(0);
    await page.getByRole("button", { name: "Previous day" }).tap();
  }
});

test("a guess in a saved meal shows as estimated, and setting the amount settles it", async ({ page }) => {
  const sheet = await openMeal(page, "Chicken bowl");
  const rice = sheet.getByRole("button", { name: /^Brown rice/ });
  await expect(rice).toContainText("Estimated");
  await rice.tap();
  await expect(sheet.getByText("Assumed: one 250 g pouch")).toBeVisible();

  // Logged as it is, the diary entry carries the guess too.
  await sheet.getByRole("button", { name: "Log it" }).tap();
  await expect(sheet.getByRole("status")).toBeVisible();
  await sheet.getByLabel("Amount in grams").fill("240");
  await sheet.getByRole("button", { name: "Save" }).tap();
  await expect(rice).toContainText("240 g");
  await expect(rice).not.toContainText("Estimated");
  await sheet.getByRole("button", { name: "Close" }).last().tap();

  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  await page.getByRole("button", { name: /^Chicken bowl/ }).tap();
  await expect(page.getByRole("button", { name: /^Brown rice/ })).toContainText("Estimated");
});

const PAST = "2026-11-19";

async function pickDay(page: Page, date: string) {
  await page.getByLabel("Choose a day").fill(date);
}

test("tapping the date jumps to any day, and Today comes back", async ({ page }) => {
  await pickDay(page, PAST);
  await expect(page.getByRole("heading", { name: "Thursday, Nov 19" })).toBeVisible();
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/past-day-${test.info().project.name}.png` });
  await page.locator("header").getByRole("button", { name: "Today" }).tap();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();

  // A phone's calendar can offer days that haven't happened, or clear the date.
  for (const date of ["2099-01-01", ""]) {
    await pickDay(page, PAST);
    await expect(page.getByRole("heading", { name: "Thursday, Nov 19" })).toBeVisible();
    await pickDay(page, date);
    await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  }

  // The longest heading still fits beside the arrows.
  await pickDay(page, "2025-09-24");
  await expect(page.getByRole("heading", { name: "Wed, Sep 24, 2025" })).toBeVisible();
  await expectNoSideScroll(page);
});

test("the tab for the screen you're on goes back to today, at the top", async ({ page }) => {
  await pickDay(page, PAST);
  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
});

test("a log made on a past day goes to that day", async ({ page }) => {
  await pickDay(page, PAST);
  await page.getByRole("button", { name: "Log food" }).tap();
  const sheet = page.getByRole("dialog");
  const days = sheet.getByRole("group", { name: "Day" });
  await expect(days.getByRole("button", { name: "Thursday, Nov 19" })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: `test-results/log-past-${test.info().project.name}.png` });
  await sheet.getByPlaceholder(/Two eggs/).fill("a slice of pie");
  await sheet.getByRole("button", { name: "Log it" }).tap();
  await expect(sheet).toBeHidden();
  const card = page.locator("div.bg-primary-soft", { hasText: "a slice of pie" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Waiting to be analyzed");

  // Unless today is picked instead.
  await page.getByRole("button", { name: "Log food" }).tap();
  await days.getByRole("button", { name: "Today" }).tap();
  await sheet.getByPlaceholder(/Two eggs/).fill("coffee this morning");
  await sheet.getByRole("button", { name: "Log it" }).tap();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("coffee this morning")).toBeHidden();
  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  await expect(page.getByText("coffee this morning")).toBeVisible();
  await expect(page.getByText("a slice of pie")).toBeHidden();

  // Today has nothing to choose.
  await page.getByRole("button", { name: "Log food" }).tap();
  await expect(days).toBeHidden();
});

test("a log from another tab goes to today", async ({ page }) => {
  await pickDay(page, PAST);
  await page.getByRole("button", { name: "Trends" }).tap();
  await page.getByRole("button", { name: "Log food" }).tap();
  await expect(page.getByRole("group", { name: "Day" })).toBeHidden();
});

test("each tab opens at the top", async ({ page }) => {
  await expect(page.getByText("Scrambled eggs")).toBeVisible();
  for (const tab of ["Nutrients", "Trends", "More", "Today"]) {
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await page.getByRole("navigation").getByRole("button", { name: tab }).tap();
    await expect(page.getByRole("heading", { level: 1, name: tab })).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    if (tab === "Trends") await expect(page.locator(".recharts-bar-rectangle").first()).toBeVisible();
    if (tab === "Nutrients") await page.getByText("Minerals", { exact: true }).tap();
  }
});

test("a meal can be made by hand", async ({ page }) => {
  await page.getByRole("button", { name: "More" }).tap();
  await page.getByRole("button", { name: "New meal" }).tap();
  const sheet = page.getByRole("dialog", { name: "New meal" });
  const save = sheet.getByRole("button", { name: "Save meal" });
  await expect(save).toBeDisabled();

  await sheet.getByLabel("Search your foods").fill("humm");
  await sheet.getByRole("button", { name: /^Hummus/ }).tap();
  await sheet.getByRole("button", { name: "Add", exact: true }).tap();
  // The last search's results are gone at once, so a quick tap can't add the same food again.
  expect(await sheet.getByRole("list", { name: "Matching foods" }).count()).toBe(0);
  await sheet.getByLabel("Search your foods").fill("chicken");
  await sheet.getByRole("button", { name: /^Chicken breast, grilled/ }).tap();
  await sheet.getByLabel("Amount in grams").fill("200");
  await sheet.getByRole("button", { name: "Add", exact: true }).tap();
  // 60 g of hummus and 200 g of chicken.
  await expect(sheet.getByLabel("Totals").locator("dd").first()).toHaveText("430");
  await expect(save).toBeDisabled();

  // It's still there after a stray tap, and after the app closes.
  await sheet.getByRole("button", { name: "Close" }).first().tap({ position: { x: 20, y: 20 } });
  await expect(sheet).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: "More" }).tap();
  await page.getByRole("button", { name: "New meal" }).tap();
  const foods = sheet.getByRole("list", { name: "Foods in this meal" });
  await expect(foods.getByRole("listitem")).toHaveCount(2);

  await foods.getByRole("button", { name: /^Chicken breast/ }).tap();
  await foods.getByLabel("Amount in grams").fill("100");
  await foods.getByRole("button", { name: "Set amount" }).tap();
  await expect(sheet.getByLabel("Totals").locator("dd").first()).toHaveText("265");

  await sheet.getByLabel("Name").fill("chicken bowl");
  await save.tap();
  await expect(sheet.getByRole("alert")).toHaveText("You already have a meal called chicken bowl.");
  await sheet.getByLabel("Name").fill("Hummus plate");
  await expect(sheet.getByRole("alert")).toBeHidden();
  await expectNoSideScroll(page);
  await page.screenshot({ path: `test-results/new-meal-${test.info().project.name}.png` });
  await save.tap();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: /^Hummus plate/ })).toContainText("265 kcal");

  // The next one starts empty.
  await page.getByRole("button", { name: "New meal" }).tap();
  await expect(sheet.getByLabel("Name")).toHaveValue("");
  await expect(foods).toBeHidden();
});

test("a food Morsel doesn't have can be described for Claude", async ({ page }) => {
  await page.getByRole("button", { name: "More" }).tap();
  await page.getByRole("button", { name: "New meal" }).tap();
  const sheet = page.getByRole("dialog", { name: "New meal" });
  await sheet.getByLabel("Name").fill("Gnocchi night");
  await sheet.getByLabel("Search your foods").fill("gnocchi");
  await expect(sheet.getByText("No foods match.")).toBeVisible();
  await sheet.getByRole("button", { name: "Not there? Describe it" }).tap();
  // What was searched for carries over.
  await expect(sheet.getByLabel("What is it, and how much?")).toHaveValue("gnocchi");
  await sheet.getByLabel("What is it, and how much?").fill("1 cup cauliflower gnocchi");
  await page.screenshot({ path: `test-results/describe-${test.info().project.name}.png` });
  await sheet.getByRole("button", { name: "Add", exact: true }).tap();
  await expect(sheet.getByText("Claude will look it up")).toBeVisible();
  await sheet.getByRole("button", { name: "Save meal" }).tap();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("status")).toContainText("Claude is looking up the rest of Gnocchi night.");

  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  await expect(page.getByText(`Save this as a meal called "Gnocchi night". Don't log it: 1 cup cauliflower gnocchi`)).toBeVisible();
});

test("a described food can be added to a saved meal", async ({ page }) => {
  const sheet = await openMeal(page, "Chicken bowl");
  await sheet.getByRole("button", { name: "Add a food" }).tap();
  await sheet.getByRole("button", { name: "Not there? Describe it" }).tap();
  await sheet.getByLabel("What is it, and how much?").fill("2 tbsp olive oil");
  await sheet.getByRole("button", { name: "Add to Chicken bowl" }).tap();
  await expect(sheet.getByRole("status")).toContainText("Claude is looking up “2 tbsp olive oil”.");
  await sheet.getByRole("button", { name: "Close" }).last().tap();
  await page.getByRole("navigation").getByRole("button", { name: "Today" }).tap();
  await expect(page.getByText(`Add this to my saved meal "Chicken bowl". Don't log it: 2 tbsp olive oil`)).toBeVisible();
});

test("a logged meal can be saved, and becomes one line", async ({ page }) => {
  const breakfast = page.locator("section", { has: page.getByRole("heading", { name: "Breakfast" }) });
  await expect(breakfast.getByText("Scrambled eggs")).toBeVisible();
  const total = (await breakfast.getByRole("heading").locator("..").locator("p").textContent())!;
  await breakfast.getByRole("button", { name: "Save as a meal" }).tap();
  const sheet = page.getByRole("dialog", { name: "Save as a meal" });
  await expect(sheet.getByRole("list", { name: "Foods in this meal" }).getByRole("listitem")).toHaveCount(2);
  await sheet.getByLabel("Name").fill("Eggs and toast");
  await page.screenshot({ path: `test-results/save-as-meal-${test.info().project.name}.png` });
  await sheet.getByRole("button", { name: "Save meal" }).tap();
  await expect(sheet).toBeHidden();

  // The day's numbers don't move.
  await expect(breakfast.getByRole("button", { name: /^Eggs and toast/ })).toContainText("2 foods");
  expect(await breakfast.getByRole("heading").locator("..").locator("p").textContent()).toBe(total);
  await expect(breakfast.getByRole("button", { name: "Save as a meal" })).toBeHidden();
  await page.getByRole("button", { name: "More" }).tap();
  await expect(page.getByRole("button", { name: /^Eggs and toast/ })).toBeVisible();
});

test("an imported day has nothing to save as a meal", async ({ page }) => {
  await page.getByRole("button", { name: "Previous day" }).tap();
  const other = page.locator("section", { has: page.getByRole("heading", { name: "Other" }) });
  await expect(other.getByText("Imported day total")).toBeVisible();
  await expect(other.getByRole("button", { name: "Save as a meal" })).toBeHidden();
});

test("long food names wrap instead of being cut off", async ({ page }) => {
  const name = page.getByRole("button", { name: /Scrambled eggs/ }).locator("span.font-medium").first();
  const cut = await name.evaluate((el) => {
    el.textContent = "Corner Bakery Multigrain Breakfast Sandwich with Roasted Peppers, large size";
    return el.scrollWidth > el.clientWidth || getComputedStyle(el).textOverflow === "ellipsis";
  });
  expect(cut).toBe(false);
  await expectNoSideScroll(page);
});

test("Nutrients starts with what stands out", async ({ page }) => {
  await page.getByRole("button", { name: "Nutrients" }).tap();
  const summary = page.getByRole("region", { name: "What stands out" });
  await expect(summary.getByRole("heading", { name: "Low" })).toBeVisible();
  await expect(summary.getByRole("button", { name: /^Calcium/ })).toBeVisible();
  // Calories and macros are on Today already.
  await expect(summary.getByRole("button", { name: /^Protein/ })).toBeHidden();
  await summary.getByRole("button", { name: /^Calcium/ }).tap();
  await expect(page.getByRole("dialog", { name: "Calcium sources" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().tap();

  // Everything reads low until the day is over, so today doesn't say so.
  await page.getByRole("tab", { name: "Today" }).tap();
  await expect(summary.getByText("Today isn't over, so anything low is left out.")).toBeVisible();
  await expect(summary.getByRole("heading", { name: "Low" })).toBeHidden();
});

test("the weight chart's scale never repeats a number", async ({ page }) => {
  await page.getByRole("button", { name: "Trends" }).tap();
  const labels = page.locator("section", { has: page.getByRole("heading", { name: "Weight" }) }).locator(".recharts-yAxis-tick-labels text");
  await expect(labels.first()).toBeVisible();
  const shown = await labels.allTextContents();
  expect(new Set(shown).size).toBe(shown.length);
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("every screen follows the phone", async ({ page }) => {
    const shot = (name: string) => page.screenshot({ path: `test-results/dark-${name}-${test.info().project.name}.png` });
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(28, 26, 23)");
    await expect(page.getByText("Scrambled eggs")).toBeVisible();
    await shot("today");
    await page.getByRole("button", { name: /Sourdough toast/ }).tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await shot("entry");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().tap();
    await page.getByRole("button", { name: "Log food" }).tap();
    await shot("log");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().tap();
    await page.getByRole("button", { name: "Trends" }).tap();
    await expect(page.locator(".recharts-bar-rectangle").first()).toBeVisible();
    await shot("trends");
    await page.getByRole("button", { name: "Nutrients" }).tap();
    await expect(page.getByRole("region", { name: "What stands out" })).toBeVisible();
    await shot("nutrients");
    await page.getByRole("button", { name: "More" }).tap();
    await expect(page.getByText("Finished, 42 min ago")).toBeVisible();
    await shot("more");
  });
});

test("in the live demo, a logged meal becomes diary rows", async ({ page }) => {
  await page.goto("/?demo=live");
  await page.getByRole("button", { name: "Log food" }).tap();
  await page.getByRole("dialog").getByRole("textbox").fill("two eggs and a banana");
  await page.getByRole("button", { name: "Log it" }).tap();
  await expect(page.getByText("Analyzing now", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Banana 1 medium/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: /^Scrambled eggs 2 eggs 182/ })).toHaveCount(2);
});

test("the live demo's weekly review is worked out from its own diary", async ({ page }) => {
  await page.goto("/?demo=live");
  const review = page.getByRole("button", { name: /Weekly review/ });
  await page.getByRole("navigation").getByRole("button", { name: "Trends" }).tap();
  const headline = await review.textContent();
  expect(headline).toMatch(/averaged [\d,]+ m?g a day, \d+% of (the limit|your target)/);
  await review.tap();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(/gave \d+% of the week's sodium/)).toBeVisible();
  await expect(sheet.getByText(/^(Protein|Sodium) averaged [\d,]+ m?g a day/).first()).toBeVisible();
});

test("the live demo says what it couldn't read, and lets you fix it", async ({ page }) => {
  await page.goto("/?demo=live");
  await page.getByRole("button", { name: "Log food" }).tap();
  await page.getByRole("dialog").getByRole("textbox").fill("sushi and 1.5 cups of rice");
  await page.getByRole("button", { name: "Log it" }).tap();
  await expect(page.getByRole("button", { name: /^White rice, cooked 1½ cups/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("This demo only knows 20 foods", { exact: false })).toBeVisible();
  await expect(page.getByText("sushi", { exact: true })).toBeVisible();

  // An open edit isn't read out from under you.
  await page.getByRole("button", { name: "Edit", exact: true }).tap();
  await page.getByLabel("Edit entry").fill("salmon");
  await page.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("button", { name: /^Grilled salmon 1 fillet/ })).toBeVisible({ timeout: 10_000 });
});

test("the live demo keeps nothing, not even a half-typed meal", async ({ page }) => {
  await page.goto("/?demo=live");
  await page.getByRole("button", { name: "Log food" }).tap();
  await page.getByRole("dialog").getByRole("textbox").fill("two eggs");
  await page.reload();
  await page.getByRole("button", { name: "Log food" }).tap();
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveValue("");
});

test("a sheet works from the keyboard", async ({ page }) => {
  const nutrient = page.getByRole("button", { name: /^Scrambled eggs/ }).first();
  await page.goto("/");
  await nutrient.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  // Tab goes round inside the sheet and never lands on the page behind it.
  for (let press = 0; press < 25; press++) {
    await page.keyboard.press("Tab");
    expect(await sheet.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(nutrient).toBeFocused();
});
