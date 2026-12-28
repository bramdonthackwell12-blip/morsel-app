// A dress rehearsal of a brand new setup, on a throwaway Supabase running on this machine:
//   supabase start && node supabase/tests/rehearsal.mjs
// It makes a login, logs a meal the way the Action Button does, then does Claude's part through
// the real agent commands, and reads the diary back the way the app does. It refuses to run
// against anything but a local project. .github/workflows/setup-test.yml runs it on every push.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const env = (...names) => names.map((name) => process.env[name]).find(Boolean) ?? assert.fail(`set ${names[0]}`);
const url = env("API_URL");
assert.match(url, /^http:\/\/(127\.0\.0\.1|localhost):/, "This is only for a local, throwaway project.");
const publicKey = env("PUBLISHABLE_KEY", "ANON_KEY");
const adminKey = env("SECRET_KEY", "SERVICE_ROLE_KEY");

async function call(path, { method = "POST", key = publicKey, token, body, text = false } = {}) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { "Content-Type": "application/json", apikey: key, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const reply = await res.text();
  assert.ok(res.ok, `${method} ${path} returned ${res.status}: ${reply}`);
  return text ? reply : reply ? JSON.parse(reply) : null;
}
const admin = (path, options = {}) => call(path, { key: adminKey, ...(adminKey.startsWith("sb_") ? {} : { token: adminKey }), ...options });
const agent = (args, input) =>
  JSON.parse(execFileSync("node", ["agent/api.mjs", ...args], { encoding: "utf8", input: input && JSON.stringify(input) }));
const step = (label) => console.log(`ok: ${label}`);

async function person(email) {
  const password = randomBytes(12).toString("hex");
  await admin("/auth/v1/admin/users", { body: { email, password, email_confirm: true } });
  return (await call("/auth/v1/token?grant_type=password", { body: { email, password } })).access_token;
}

const you = await person("you@example.com");
const [profile] = await call("/rest/v1/profile?select=timezone", { method: "GET", token: you });
assert.ok(profile.timezone);
step("a new login gets a profile");

const { token: shortcut } = await call("/functions/v1/shortcut-token", { token: you });
const said = "two eggs and a slice of toast";
assert.equal(await call("/functions/v1/ingest?reply=text", { token: shortcut, body: { text: said }, text: true }), `Logged: ${said}`);
step("the Action Button's token logs a meal by voice");

const { reason } = await call("/functions/v1/process-now", { token: you });
assert.equal(reason, "fire secrets not set");
step("Process now works, and says the cloud task isn't connected yet");

const token = randomBytes(32).toString("hex");
const run = await admin("/rest/v1/rpc/begin_run", {
  body: { p_mode: "process-inbox", p_fired_by: "manual", p_token_sha256: createHash("sha256").update(token).digest("hex") },
});
assert.ok(run.started, JSON.stringify(run));
agent(["start", JSON.stringify({ mode: "process-inbox", run_id: run.run_id, token })]);
const { inputs } = agent(["claim"]);
assert.deepEqual(inputs.map((input) => input.raw_text), [said]);
step("Claude's commands reach the database with a one-run token, and claim the meal");

const egg = { 1008: 148, 1003: 10, 1005: 1.6, 1004: 11, 1093: 145 };
const saved = agent(["submit"], {
  input_id: inputs[0].id,
  foods: [
    { name: "Scrambled eggs", source: "estimate", per_100g: egg, grams: 122, meal: "breakfast", confidence: "medium" },
    { name: "Toast", source: "web", per_serving: { 1008: 95, 1003: 3.6, 1005: 18, 1004: 1.2 }, serving_grams: 36, servings: 1, meal: "breakfast", confidence: "high" },
  ],
});
assert.equal(saved.foods, 2);
agent(["finish", "logged breakfast"]);
step("the meal is saved, and the arithmetic is the server's");

const diary = await call("/rest/v1/food_entries?select=name,kcal,nutrients&order=name", { method: "GET", token: you });
assert.deepEqual(diary.map((row) => [row.name, Number(row.kcal)]), [["Scrambled eggs", 180.56], ["Toast", 95]]);
assert.equal("1093" in diary[1].nutrients, false, "unknown sodium has to stay unknown, never 0");
step("the app shows both foods, and unknown sodium stays unknown");

const stranger = await person("stranger@example.com");
assert.deepEqual(await call("/rest/v1/food_entries?select=id", { method: "GET", token: stranger }), []);
step("another login sees none of it");
assert.throws(() => execFileSync("node", ["agent/api.mjs", "claim"], { stdio: "pipe" }), /401/);
step("the run's token stopped working when the run ended");
console.log("\nThe whole path works on a brand new project.");
