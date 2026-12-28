import { beforeEach, expect, test, vi } from "vitest";
import type { NewInput } from "./types";

// A stand-in for the phone's storage, since these tests run without a browser.
const store = new Map<string, string>();
let full = false;
vi.stubGlobal("localStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (full) throw new Error("full");
    store.set(key, value);
  },
});
const phone = { onLine: true };
vi.stubGlobal("navigator", phone);

// A fresh copy each time, as if the app had just been opened.
const open = async () => {
  vi.resetModules();
  return await import("./outbox");
};
const refresh = async () => {};

beforeEach(() => {
  store.clear();
  phone.onLine = true;
  full = false;
});

test("a log keeps the day and time it was said", async () => {
  const { newInput } = await open();
  // 1:30 am in Los Angeles, which still belongs to the day before.
  const input = newInput("cereal", "app_voice", "a", { now: new Date("2026-12-26T09:30:00Z"), tz: "America/Los_Angeles" });
  expect(input).toEqual({
    id: "a", raw_text: "cereal", source: "app_voice", tz: "America/Los_Angeles",
    local_date: "2026-12-25", local_time: "01:30:00", logged_at: "2026-12-26T09:30:00.000Z",
  });
});

test("a log for a past day goes to that day, with no clock time", async () => {
  const { newInput } = await open();
  const now = new Date("2026-12-26T20:00:00Z");
  const past = newInput("chili", "app_text", "a", { day: "2026-12-23", now, tz: "America/Los_Angeles" });
  expect(past).toMatchObject({ local_date: "2026-12-23", local_time: null, logged_at: "2026-12-26T20:00:00.000Z" });

  // The day being looked at can become today while the app stays open, and never lies ahead.
  for (const day of ["2026-12-26", "2026-12-27", null]) {
    expect(newInput("chili", "app_text", "a", { day, now, tz: "America/Los_Angeles" }))
      .toMatchObject({ local_date: "2026-12-26", local_time: "12:00:00" });
  }
});

test("without a signal it waits, survives the app closing, and is sent once back", async () => {
  phone.onLine = false;
  const before = await open();
  before.addToOutbox(before.newInput("eggs", "app_text", "a"));
  const send = vi.fn(async (_: NewInput) => {});
  await before.sendOutbox(send, refresh);
  expect(send).not.toHaveBeenCalled();

  const after = await open();
  expect(after.waitingToSend().map((item) => item.raw_text)).toEqual(["eggs"]);
  phone.onLine = true;
  await after.sendOutbox(send, refresh);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].id).toBe("a");
  expect(after.waitingToSend()).toEqual([]);
  expect((await open()).waitingToSend()).toEqual([]);
});

test("trying with no signal doesn't stop the next try, while the app stays open", async () => {
  phone.onLine = false;
  const box = await open();
  box.addToOutbox(box.newInput("eggs", "app_text", "a"));
  const send = vi.fn(async () => {});
  await box.sendOutbox(send, refresh);
  phone.onLine = true;
  await box.sendOutbox(send, refresh);
  expect(send).toHaveBeenCalledTimes(1);
  expect(box.waitingToSend()).toEqual([]);
});

test("a failed send stays for the next try, and doesn't hold up the ones after it", async () => {
  const box = await open();
  for (const id of ["a", "b", "c"]) box.addToOutbox(box.newInput(id, "app_text", id));
  const sent: string[] = [];
  await box.sendOutbox(async (input) => {
    if (input.id === "b" && !sent.includes("fail")) {
      sent.push("fail");
      throw new Error("Load failed");
    }
    sent.push(input.id);
  }, refresh);
  expect(sent).toEqual(["a", "fail", "c"]);
  expect(box.waitingToSend().map((item) => item.id)).toEqual(["b"]);
  // Its card can now offer to cancel it.
  expect([box.wasRefused("a"), box.wasRefused("b")]).toEqual([false, true]);

  await box.sendOutbox(async (input) => { sent.push(input.id); }, refresh);
  expect(sent).toEqual(["a", "fail", "c", "b"]);
  expect(box.wasRefused("b")).toBe(false);
});

test("two open tabs keep each other's logs", async () => {
  const one = await open();
  const two = await open();
  expect([one.waitingToSend(), two.waitingToSend()]).toEqual([[], []]);
  one.addToOutbox(one.newInput("eggs", "app_text", "a"));
  two.addToOutbox(two.newInput("toast", "app_text", "b"));
  one.addToOutbox(one.newInput("coffee", "app_text", "c"));
  two.removeFromOutbox("b");
  expect((await open()).waitingToSend().map((item) => item.id)).toEqual(["a", "c"]);
});

test("asking twice sends once, and one added meanwhile goes too", async () => {
  const box = await open();
  box.addToOutbox(box.newInput("a", "app_text", "a"));
  const sent: string[] = [];
  const send = async (input: NewInput) => {
    if (input.id === "a") box.addToOutbox(box.newInput("b", "app_text", "b"));
    await Promise.resolve();
    sent.push(input.id);
  };
  await Promise.all([box.sendOutbox(send, refresh), box.sendOutbox(send, refresh)]);
  expect(sent).toEqual(["a", "b"]);
});

test("a send that never answers gives up, and the log stays", async () => {
  vi.useFakeTimers();
  const box = await open();
  box.addToOutbox(box.newInput("a", "app_text", "a"));
  const done = box.sendOutbox(() => new Promise(() => {}), refresh);
  await vi.advanceTimersByTimeAsync(20_000);
  await done;
  vi.useRealTimers();
  expect(box.waitingToSend()).toHaveLength(1);
});

test("a phone that can't store it says so, and damaged storage starts empty", async () => {
  const box = await open();
  full = true;
  expect(() => box.addToOutbox(box.newInput("a", "app_text", "a"))).toThrow("full");
  expect(box.waitingToSend()).toEqual([]);
  store.set("morsel.outbox", "{not json");
  expect((await open()).waitingToSend()).toEqual([]);
});
