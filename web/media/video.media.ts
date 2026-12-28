// Records docs/media/morsel-demo.mp4 and .gif from the live demo, in one take. Needs ffmpeg.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";

const OUT = "../docs/media";
const SAID = "Grilled salmon, a cup of rice and broccoli for dinner";

test("video", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.clock.setFixedTime(new Date("2027-01-15T18:42:00-05:00"));
  await page.goto("/?demo=live");
  await page.addStyleTag({
    content: `.demo-label { display: none }
      #finger { position: fixed; z-index: 99; width: 44px; height: 44px; margin: -22px; border-radius: 50%; pointer-events: none;
        background: rgb(61 57 41 / .28); box-shadow: 0 0 0 1.5px rgb(255 255 255 / .75); opacity: 0; transform: scale(1.5); transition: opacity .16s, transform .16s }
      #finger.on { opacity: 1; transform: scale(1) }`,
  });
  await page.evaluate(() => document.body.append(Object.assign(document.createElement("div"), { id: "finger" })));
  await expect(page.getByRole("navigation")).toBeVisible();

  const frames = mkdtempSync(join(tmpdir(), "morsel-video-"));
  mkdirSync(frames, { recursive: true });
  const shown: { file: string; at: number }[] = [];
  const cdp = await context.newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = join(frames, `${String(shown.length).padStart(5, "0")}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    shown.push({ file, at: metadata.timestamp! });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });

  const pause = (ms: number) => page.waitForTimeout(ms);
  const tap = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    await page.evaluate(([x, y]) => {
      const finger = document.getElementById("finger")!;
      finger.style.left = `${x}px`;
      finger.style.top = `${y}px`;
      finger.classList.add("on");
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    await pause(260);
    await target.click();
    await page.evaluate(() => document.getElementById("finger")!.classList.remove("on"));
  };
  const glide = (to: number, ms: number) => page.evaluate(([top, time]) => new Promise<void>((done) => {
    const from = window.scrollY;
    const start = performance.now();
    const move = () => {
      const t = Math.min((performance.now() - start) / time, 1);
      window.scrollTo(0, from + (top - from) * (1 - (1 - t) ** 3));
      if (t < 1) requestAnimationFrame(move);
      else done();
    };
    move();
  }), [to, ms] as const);
  const tab = (name: string) => tap(page.getByRole("navigation").getByRole("button", { name }));

  await pause(1500); // The ring has finished filling
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 804, maxHeight: 1748 });
  await pause(900);
  await tap(page.getByRole("button", { name: "Log food" }));
  await pause(450);
  const box = page.getByRole("dialog").getByRole("textbox");
  for (const word of SAID.split(/(?<= )/)) {
    await box.pressSequentially(word);
    await pause(110);
  }
  await pause(400);
  await tap(page.getByRole("button", { name: "Log it" }));
  await expect(page.getByText("Grilled salmon", { exact: true })).toBeVisible({ timeout: 8000 });
  await pause(900);
  await glide(420, 900);
  await pause(700);
  await tap(page.getByRole("button", { name: /Grilled salmon/ }));
  await pause(1700);
  await tap(page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last());
  await pause(300);
  await tab("Trends");
  await pause(1000);
  await tap(page.getByRole("tab", { name: "Month" }));
  await pause(1300);
  await tab("Nutrients");
  await pause(1500);
  await glide(330, 900);
  await pause(600);
  await tab("Trends");
  await pause(500);
  await tap(page.getByRole("button", { name: /Weekly review/ }));
  await pause(2600);
  await cdp.send("Page.stopScreencast");

  // Each frame stays up until the next one came.
  const list = shown.map(({ file, at }, index) => `file '${file.replaceAll("\\", "/")}'\nduration ${Math.max((shown[index + 1]?.at ?? at + 0.6) - at, 0.001).toFixed(4)}`);
  writeFileSync(join(frames, "list.txt"), `${list.join("\n")}\nfile '${shown.at(-1)!.file.replaceAll("\\", "/")}'\n`);
  const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", join(frames, "list.txt"), ...args]);
  ffmpeg("-vf", "fps=30,scale=804:-2:flags=lanczos:in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p",
    // Browsers wash the pale colors out unless the file says which kind of color it uses.
    "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-c:v", "libx264", "-preset", "slow", "-crf", "25", "-movflags", "+faststart", `${OUT}/morsel-demo.mp4`);
  ffmpeg("-vf", "fps=12,scale=320:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none", `${OUT}/morsel-demo.gif`);
  rmSync(frames, { recursive: true });
});
