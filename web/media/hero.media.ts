// Builds docs/media/hero.png from the other pictures, and the small copies the showcase page embeds.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "@playwright/test";

const DOCS = "../docs/media";
const SMALL = "../showcase/media";
const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);

test("hero", async ({ browser }) => {
  const picture = (name: string) => `data:image/png;base64,${readFileSync(`${DOCS}/${name}.png`).toString("base64")}`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 2, isMobile: false });
  await page.setContent(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..125,400..900&display=block">
    <style>
      body { margin: 0; width: 1280px; height: 640px; overflow: hidden; position: relative; background: #faf9f5; color: #26231a; font: 500 25px/1.4 Archivo, sans-serif }
      .text { position: absolute; left: 64px; top: 52px; width: 560px }
      .rule { height: 12px; background: #26231a; margin-bottom: 16px }
      b { font-weight: 900; font-stretch: 112%; letter-spacing: -.03em; font-size: 34px }
      h1 { font-weight: 900; font-stretch: 112%; font-size: 104px; line-height: .95; letter-spacing: -.045em; margin: 34px 0 30px }
      p { margin: 0; color: #615d50; width: 500px }
      .foot { border-top: 6px solid #26231a; margin-top: 38px; padding-top: 12px; display: flex; justify-content: space-between; font-weight: 800; font-size: 21px }
      .phone { position: absolute; width: 262px; height: 570px; border-radius: 44px; padding: 8px; background: #17150f; box-shadow: 0 24px 60px rgb(61 57 41 / .28); box-sizing: border-box }
      img { width: 100%; height: 100%; object-fit: cover; object-position: top; border-radius: 37px; display: block }
    </style>
    <div class="text"><div class="rule"></div><b>Morsel</b><h1>Say what you&nbsp;ate.</h1>
      <p>Claude Code turns it into calories, macros, vitamins and minerals, in your own database.</p>
      <div class="foot"><span>By voice</span><span>Open source</span><span>$0 beyond Claude</span></div></div>
    <div class="phone" style="left:690px;top:118px"><img src="${picture("entry-light")}"></div>
    <div class="phone" style="left:1036px;top:118px"><img src="${picture("trends-dark")}"></div>
    <div class="phone" style="left:863px;top:34px"><img src="${picture("today-light")}"></div>`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${DOCS}/hero.png` });
  await page.close();
});

test("small copies", () => {
  for (const name of ["log-light", "analyzing-light", "today-light", "entry-light", "trends-light", "nutrients-light", "review-light", "more-light", "today-dark"])
    ffmpeg("-i", `${DOCS}/${name}.png`, "-vf", "scale=600:-1:flags=lanczos", "-c:v", "libwebp", "-quality", "82", `${SMALL}/${name}.webp`);
  ffmpeg("-i", `${DOCS}/morsel-demo.mp4`, "-vf", "scale=600:-2:flags=lanczos", "-c:v", "libx264", "-preset", "veryslow", "-crf", "26", "-an", "-movflags", "+faststart", `${SMALL}/demo.mp4`);
});
