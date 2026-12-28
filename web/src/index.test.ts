import { describe, expect, test } from "vitest";
import css from "./index.css?raw";

// Words need 4.5 to 1 against what they sit on, in both modes.
const tokens = (block: string) =>
  Object.fromEntries([...block.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, name, hex]) => [name, hex]));
const light = tokens(css.slice(css.indexOf("@theme"), css.indexOf(":root")));
const dark = { ...light, ...tokens(css.slice(css.indexOf("prefers-color-scheme: dark"))) };

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const PAIRS: [string, string[]][] = [
  ["ink", ["bg", "surface", "surface-2", "primary-soft", "raised"]],
  ["muted", ["bg", "surface", "surface-2", "primary-soft"]],
  ["primary-deep", ["bg", "surface", "surface-2", "primary-soft"]],
  ["bad", ["bg", "surface", "surface-2", "primary-soft"]],
];

describe.each([["light", light], ["dark", dark]])("%s mode", (_, colors) => {
  test.each(PAIRS.flatMap(([text, grounds]) => grounds.map((ground) => [text, ground])))("%s on %s", (text, ground) => {
    expect(contrast(colors[text], colors[ground])).toBeGreaterThanOrEqual(4.5);
  });
  test.each(["action", "bad-fill", "note"])("white on %s", (ground) => {
    expect(contrast("#ffffff", colors[ground])).toBeGreaterThanOrEqual(4.5);
  });
});
