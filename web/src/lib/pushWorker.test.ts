import { beforeEach, expect, test, vi } from "vitest";
import script from "../../public/push.js?raw";

// public/push.js runs inside the service worker, so it's loaded here with a stand-in for one.
type Handler = (event: Record<string, unknown>) => void;
const handlers: Record<string, Handler> = {};
const windows: { focus: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }[] = [];
const showNotification = vi.fn(async (_title: string, _options: Record<string, unknown>) => {});
const openWindow = vi.fn(async (_url: string) => {});
const self = {
  addEventListener: (name: string, handler: Handler) => { handlers[name] = handler; },
  registration: { showNotification },
  clients: { matchAll: async () => windows, openWindow },
};
new Function("self", script)(self);

const fire = async (name: string, event: Record<string, unknown>) => {
  let work: unknown;
  handlers[name]({ ...event, waitUntil: (promise: unknown) => { work = promise; } });
  await work;
};
const tap = (url: string | undefined) => fire("notificationclick", { notification: { close: vi.fn(), data: { url } } });

beforeEach(() => {
  windows.length = 0;
  vi.clearAllMocks();
});

test("a push shows its words", async () => {
  await fire("push", { data: { json: () => ({ title: "Anything missing today?", body: "So far: lunch.", url: "/?log=1", tag: "evening" }) } });
  expect(showNotification).toHaveBeenCalledWith("Anything missing today?", expect.objectContaining({ body: "So far: lunch.", tag: "evening", data: { url: "/?log=1" } }));
});

test("a damaged push still shows something, or the iPhone would cancel them", async () => {
  await fire("push", { data: { json: () => { throw new Error("bad"); } } });
  await fire("push", { data: null });
  expect(showNotification).toHaveBeenCalledTimes(2);
  expect(showNotification.mock.calls[0][0]).toBe("Morsel");
});

test("tapping it opens Morsel, or brings it forward when it's already open", async () => {
  await tap("/?log=1");
  expect(openWindow).toHaveBeenCalledWith("/?log=1");

  windows.push({ focus: vi.fn(async () => {}), postMessage: vi.fn() });
  await tap("/?log=1");
  expect(openWindow).toHaveBeenCalledTimes(1);
  expect(windows[0].postMessage).toHaveBeenCalledWith({ type: "open", url: "/?log=1" });
  expect(windows[0].focus).toHaveBeenCalled();
});
