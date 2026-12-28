// Notifications on this phone. iPhones only allow them for an app on the Home Screen, and only
// ask after a tap.
import type { PushState } from "./types";

const KEY = "morsel.pushKey";
const OFF = "morsel.pushOff";

export interface PhoneAddress {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushServer {
  key(): Promise<string>;
  save(address: PhoneAddress): Promise<void>;
  remove(endpoint: string): Promise<void>;
}

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function bytes(base64url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64url.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}

function worker(): Promise<ServiceWorkerRegistration> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Close Morsel and open it again, then try once more.")), 10_000)),
  ]);
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return /iphone|ipad|ipod/i.test(navigator.userAgent) ? "install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "off";
  return await (await worker()).pushManager.getSubscription() ? "on" : "off";
}

async function subscribe(server: PushServer) {
  const { pushManager } = await worker();
  const key = localStorage.getItem(KEY) ?? await server.key();
  localStorage.setItem(KEY, key);
  let subscription = await pushManager.getSubscription();
  subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("This phone didn't give Morsel an address for notifications.");
  await server.save({ endpoint, p256dh: keys.p256dh, auth: keys.auth });
}

export async function turnOnPush(server: PushServer) {
  // First, with nothing awaited before it, or the iPhone doesn't count it as your tap.
  if (await Notification.requestPermission() !== "granted") {
    throw new Error("Notifications aren't allowed. Turn them on in iPhone Settings, under Notifications, then Morsel.");
  }
  localStorage.removeItem(OFF);
  await subscribe(server);
}

export async function turnOffPush(server: PushServer) {
  localStorage.setItem(OFF, "yes");
  // A project restored from a backup signs with a new key, so turning them back on asks for it again.
  localStorage.removeItem(KEY);
  const subscription = await (await worker()).pushManager.getSubscription();
  if (!subscription) return;
  await server.remove(subscription.endpoint);
  await subscription.unsubscribe();
}

// iPhones sometimes drop an address without saying. Checked each time the app opens, so that
// never quietly ends the reminders.
export async function keepPushOn(server: PushServer) {
  if (!supported() || Notification.permission !== "granted" || localStorage.getItem(OFF)) return;
  await subscribe(server);
}
