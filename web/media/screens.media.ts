import { expect, type Page, test } from "@playwright/test";

const OUT = "../docs/media";
const NOW = new Date("2027-01-15T18:42:00-05:00");

async function open(page: Page, path = "/?demo=live", scheme: "light" | "dark" = "light") {
  await page.clock.install({ time: NOW });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto(path);
  await page.addStyleTag({ content: ".demo-label { display: none }" });
  await expect(page.getByRole("navigation")).toBeVisible();
  await page.clock.runFor(1000);
}
const shot = async (page: Page, name: string) => {
  await page.clock.runFor(1000);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const tab = (page: Page, name: string) => page.getByRole("navigation").getByRole("button", { name }).click();

async function log(page: Page, text: string) {
  await page.getByRole("button", { name: /log food/i }).click();
  await page.getByRole("dialog").getByRole("textbox").fill(text);
}
const logged = async (page: Page) => {
  await log(page, "Grilled salmon, a cup of rice and broccoli for dinner");
  await page.getByRole("button", { name: "Log it" }).click();
  await page.clock.runFor(6000);
  await expect(page.getByText("Grilled salmon", { exact: true })).toBeVisible();
};

for (const scheme of ["light", "dark"] as const) {
  test(`today ${scheme}`, async ({ page }) => {
    await open(page, "/?demo=live", scheme);
    await logged(page);
    await shot(page, `today-${scheme}`);
    await page.evaluate(() => window.scrollTo(0, 330));
    await shot(page, `diary-${scheme}`);
  });
  test(`trends ${scheme}`, async ({ page }) => {
    await open(page, "/?demo=live", scheme);
    await tab(page, "Trends");
    await page.getByRole("tab", { name: "Month" }).click();
    await shot(page, `trends-${scheme}`);
  });
  test(`nutrients ${scheme}`, async ({ page }) => {
    await open(page, "/?demo=live", scheme);
    await tab(page, "Nutrients");
    await shot(page, `nutrients-${scheme}`);
  });
}

test("log", async ({ page }) => {
  await open(page);
  await log(page, "Grilled salmon, a cup of rice and broccoli for dinner");
  await shot(page, "log-light");
  await page.getByRole("button", { name: "Log it" }).click();
  await page.clock.runFor(2000);
  await shot(page, "analyzing-light");
});

test("one food", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /Chicken burrito bowl/ }).click();
  await shot(page, "entry-light");
});

test("weekly review", async ({ page }) => {
  await open(page, "/?demo=live&review=1");
  await shot(page, "review-light");
});

test("more", async ({ page }) => {
  await open(page);
  await tab(page, "More");
  await shot(page, "more-light");
});
