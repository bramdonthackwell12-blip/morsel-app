import { strict as assert } from "node:assert";
import { test } from "node:test";
import { encryptMessage, fromBase64Url, isPushService, newSigningKey, publicKey, signedBy, toBase64Url } from "./webpush.ts";

// The worked example in RFC 8291, section 5.
const RFC = {
  message: "When I grow up, I want to be a watermelon",
  ourPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  ourPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  theirPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  sent: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

test("encrypts exactly like the RFC's example", async () => {
  const point = fromBase64Url(RFC.ourPublic);
  const jwk = { kty: "EC", crv: "P-256", x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)), d: RFC.ourPrivate };
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const keys = {
    privateKey: await crypto.subtle.importKey("jwk", jwk, curve, true, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("raw", point, curve, true, []),
  };
  const sent = await encryptMessage(RFC.message, { p256dh: RFC.theirPublic, auth: RFC.auth }, { keys, salt: fromBase64Url(RFC.salt) });
  assert.equal(toBase64Url(sent), RFC.sent);
});

test("two copies of one message never look alike", async () => {
  const to = { p256dh: RFC.theirPublic, auth: RFC.auth };
  const [a, b] = await Promise.all([encryptMessage("hi", to), encryptMessage("hi", to)]);
  assert.notEqual(toBase64Url(a), toBase64Url(b));
});

test("the signature checks out, and names the push service and an expiry", async () => {
  const key = await newSigningKey();
  const now = Date.UTC(2026, 11, 25);
  const header = await signedBy(key, "https://web.push.apple.com/abc", "https://example.test", now);
  const [, token, shown] = header.match(/^vapid t=(.+), k=(.+)$/)!;
  assert.equal(shown, publicKey(key));
  assert.equal(fromBase64Url(shown).length, 65);

  const [head, claims, signature] = token.split(".");
  const read = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
  assert.deepEqual(read(head), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(read(claims), { aud: "https://web.push.apple.com", exp: now / 1000 + 43200, sub: "https://example.test" });
  const verifier = await crypto.subtle.importKey("raw", fromBase64Url(shown), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" }, verifier, fromBase64Url(signature), new TextEncoder().encode(`${head}.${claims}`),
  ));
});

test("only real push services are called", () => {
  for (const ok of ["https://web.push.apple.com/x", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/x"]) {
    assert.ok(isPushService(ok), ok);
  }
  for (const bad of [
    "http://web.push.apple.com/x", "https://web.push.apple.com.evil.test/x", "https://evilpush.apple.com.test/",
    "https://notpush.apple.com/x", "https://web.push.apple.com:8443/x", "https://localhost/x", "nonsense",
  ]) assert.ok(!isPushService(bad), bad);
});
