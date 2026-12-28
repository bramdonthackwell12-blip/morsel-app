// Web Push by hand: encrypts a message for one phone (RFC 8291) and signs the request so the
// push service knows who sent it (RFC 8292). Only WebCrypto, so there's no library to trust.

export interface PushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const encoder = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}

function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

async function hkdf(salt: BufferSource, secret: BufferSource, info: BufferSource, length: number) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

const ECDH = { name: "ECDH", namedCurve: "P-256" };
const RECORD_SIZE = 4096;

// `fixed` is only for the RFC's worked example. Otherwise both are new for every message.
export async function encryptMessage(
  message: string,
  to: Pick<PushSubscription, "p256dh" | "auth">,
  fixed?: { keys: CryptoKeyPair; salt: Uint8Array<ArrayBuffer> },
): Promise<Uint8Array<ArrayBuffer>> {
  const theirs = fromBase64Url(to.p256dh);
  const keys = fixed?.keys ?? await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]) as CryptoKeyPair;
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ours = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));

  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, ECDH, false, []) },
    keys.privateKey,
    256,
  );
  const secret = await hkdf(fromBase64Url(to.auth), shared, join(encoder.encode("WebPush: info\0"), theirs, ours), 32);
  const contentKey = await hkdf(salt, secret, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, secret, encoder.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  // 2 marks the last record, and there's only ever one.
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, join(encoder.encode(message), new Uint8Array([2])));

  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD_SIZE);
  return join(salt, size, new Uint8Array([ours.length]), ours, new Uint8Array(sealed));
}

// The signing key as the app needs it to sign up, and as the push service checks it.
export function publicKey(key: JsonWebKey): string {
  return toBase64Url(join(new Uint8Array([4]), fromBase64Url(key.x!), fromBase64Url(key.y!)));
}

export async function newSigningKey(): Promise<JsonWebKey> {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  return await crypto.subtle.exportKey("jwk", keys.privateKey);
}

const TWELVE_HOURS = 12 * 60 * 60;

export async function signedBy(key: JsonWebKey, endpoint: string, contact: string, now = Date.now()): Promise<string> {
  const part = (value: unknown) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const unsigned = [
    part({ typ: "JWT", alg: "ES256" }),
    part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + TWELVE_HOURS, sub: contact }),
  ].join(".");
  const signer = await crypto.subtle.importKey("jwk", key, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signer, encoder.encode(unsigned));
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${publicKey(key)}`;
}

const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

// The address comes from a browser, so only the real push services are ever called.
export function isPushService(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && url.port === "" && PUSH_HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

// Returns the push service's status. 404 and 410 mean the phone turned notifications off.
export async function sendPush(
  to: PushSubscription,
  message: unknown,
  { key, contact, ttlSeconds }: { key: JsonWebKey; contact: string; ttlSeconds: number },
): Promise<number> {
  if (!isPushService(to.endpoint)) return 410;
  const res = await fetch(to.endpoint, {
    method: "POST",
    headers: {
      Authorization: await signedBy(key, to.endpoint, contact),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttlSeconds),
      Urgency: "high",
    },
    body: await encryptMessage(JSON.stringify(message), to),
    signal: AbortSignal.timeout(10_000),
  });
  await res.body?.cancel();
  return res.status;
}
