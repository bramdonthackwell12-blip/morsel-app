#!/usr/bin/env node
// Sets Morsel up on your own accounts, and checks each step really worked. Needs only Node 22.
// Run it with no arguments to see the commands. SETUP.md says when to use each one.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const CONFIG = new URL("../morsel.config.json", import.meta.url);
const TASK_PROMPT = new URL("../agent/task-prompt.txt", import.meta.url);
const FUNCTIONS = ["agent-api", "dispatch", "import", "ingest", "notify", "process-now", "shortcut-token"];
// [option, USDA nutrient ID]. Net carbs is Morsel's own, so its ID sits outside USDA's range.
const TARGETS = [["kcal", 1008], ["protein", 1003], ["net-carbs", 9001], ["fat", 1004]];

const USAGE = `Commands:
  config --url <https://REF.supabase.co> --key <sb_publishable_...> [--app-url <https://...>]
        Save your project's public addresses in morsel.config.json. Run it again to change one
  sql   --timezone <Area/City> [--kcal 2000 --protein 120 --net-carbs 225 --fat 70]
        Print the SQL that points Cron at your project and sets your time zone and targets
  sql   --check
        Print the SQL that shows whether that worked
  task  Print the cloud task's prompt and the one web address it may reach
  check Test the live setup from outside: database, sign-ups, functions and app
  import-token
        Make the one-hour token scripts/import-cronometer.mjs needs, and print the SQL that allows it
  ready Fail unless morsel.config.json is filled in
  env   Print the project's reference and public key for GitHub Actions`;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [command, ...rest] = process.argv.slice(2);
const options = {};
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith("--")) fail(`Didn't expect "${rest[i]}".\n\n${USAGE}`);
  const name = rest[i].slice(2);
  options[name] = rest[i + 1] === undefined || rest[i + 1].startsWith("--") ? true : rest[++i];
}

const config = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")) : {};
const filled = (value) => typeof value === "string" && value !== "" && !value.includes("YOUR-");
const isLocal = (url) => /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url);
const projectRef = () => new URL(config.supabaseUrl).hostname.split(".")[0];

function needConfig() {
  if (!filled(config.supabaseUrl) || !filled(config.supabasePublishableKey)) {
    fail("morsel.config.json still has its placeholders. Run: node scripts/setup.mjs config --url ... --key ...");
  }
  mustBePublic(config.supabasePublishableKey);
}

// Everything in morsel.config.json ends up in the web app, where anyone can read it.
function mustBePublic(key) {
  const payload = String(key).split(".")[1];
  const role = payload && Buffer.from(payload, "base64url").toString().match(/"role"\s*:\s*"(\w+)"/)?.[1];
  if (String(key).startsWith("sb_secret_") || role === "service_role") {
    fail("That's the SECRET key. It opens the whole database, so it never goes in a file here. Use the publishable key, sb_publishable_...");
  }
  if (!String(key).startsWith("sb_publishable_") && role !== "anon") fail("The key must be the publishable one, sb_publishable_...");
}

function saveConfig() {
  const url = options.url ?? config.supabaseUrl;
  const key = options.key ?? config.supabasePublishableKey;
  const appUrl = (options["app-url"] ?? config.appUrl)?.replace(/\/+$/, "");
  const cleanUrl = String(url).replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(cleanUrl) && !isLocal(cleanUrl)) {
    fail("--url must be your project's address, like https://abcdefghijklmnopqrst.supabase.co");
  }
  mustBePublic(key);
  writeFileSync(CONFIG, `${JSON.stringify({ supabaseUrl: cleanUrl, supabasePublishableKey: key, appUrl }, null, 2)}\n`);
  console.log("Saved morsel.config.json. Commit it: the cloud task reads it from your repo, and nothing in it is secret.");
}

function setupSql() {
  if (options.check) return console.log(CHECK_SQL);
  needConfig();
  const timezone = options.timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone === true ? "" : timezone }).format();
  } catch {
    fail("--timezone must be a name like America/New_York or Europe/London");
  }
  if (!timezone) fail("--timezone is needed, such as America/New_York");
  const targets = TARGETS.filter(([name]) => options[name] !== undefined).map(([name, id]) => {
    const amount = Number(options[name]);
    if (!(amount > 0)) fail(`--${name} must be a number above 0`);
    return `(${id}, ${amount})`;
  });
  console.log(`-- Run this in Supabase's SQL Editor after you've made your login in Authentication > Users.
-- It's safe to run again.

-- Where Cron sends its calls.
select vault.update_secret((select id from vault.secrets where name = 'project_url'), '${config.supabaseUrl}');

-- Which day a meal belongs to, and when 10 pm is.
update public.profile set timezone = '${timezone}';
${targets.length === 0 ? "" : `
-- Daily targets, from the start of time so imported history uses them too.
insert into public.targets (user_id, nutrient_id, effective_from, min_amount)
select p.user_id, t.nutrient_id, '2000-01-01', t.amount
from public.profile p, (values ${targets.join(", ")}) as t (nutrient_id, amount)
on conflict (user_id, nutrient_id, effective_from) do update set min_amount = excluded.min_amount;
`}`);
}

const CHECK_SQL = `-- Every row should say true.
select 'You have one login with a profile' as check, (select count(*) = 1 from public.profile) as ok
union all select 'Cron knows your project', (select decrypted_secret not like '%YOUR-PROJECT%' from vault.decrypted_secrets where name = 'project_url')
union all select 'Both Cron jobs are on', (select count(*) = 2 from cron.job where active and jobname in ('morsel-dispatch', 'morsel-notify'))
union all select 'The nutrient list is loaded', (select count(*) > 60 from public.nutrients)
union all select 'The restaurant menus are loaded', (select count(*) > 50 from public.foods where source = 'web')
union all select 'The app and the functions can use the tables', (select bool_and(has_table_privilege('service_role', c.oid, 'select')
  and (c.relname = 'api_tokens' or has_table_privilege('authenticated', c.oid, 'select'))) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v'))
union all select 'You have a calorie target', exists (select 1 from public.targets where nutrient_id = 1008);`;

async function get(url, init) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
    return { status: res.status, text: await res.text() };
  } catch (err) {
    return { status: 0, text: String(err.cause?.code ?? err.message) };
  }
}

async function check() {
  needConfig();
  const { supabaseUrl: url, supabasePublishableKey: apikey, appUrl } = config;
  let bad = 0;
  const report = (ok, label, fix) => {
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FIX "} ${label}${ok ? "" : `\n     ${fix}`}`);
  };

  // The made-up token makes each function look it up, so this also shows that it can reach the database.
  const made = { Authorization: `Bearer ${"0".repeat(64)}`, "x-dispatch-secret": "0".repeat(64) };
  const [settings, stranger, ...functions] = await Promise.all([
    get(`${url}/auth/v1/settings`, { headers: { apikey } }),
    get(`${url}/rest/v1/inputs?select=id&limit=1`, { headers: { apikey } }),
    ...FUNCTIONS.flatMap((name) => [{}, made].map((headers) => get(`${url}/functions/v1/${name}`, { method: "POST", body: "{}", headers }))),
  ]);
  report(settings.status === 200, "Your project answers", `It said ${settings.status || settings.text}. Check the address and key in morsel.config.json, and that the project isn't paused.`);
  if (settings.status === 200) {
    report(JSON.parse(settings.text).disable_signup === true, "Nobody else can sign up", "In Supabase, open Authentication > Sign In / Providers and turn off \"Allow new users to sign up\".");
  }
  report([401, 403].includes(stranger.status), "A stranger can't read your diary",
    stranger.status === 404 ? "The tables aren't there yet. Apply supabase/migrations." : `Reading it signed out returned ${stranger.status}. Stop and find out why before logging anything.`);
  FUNCTIONS.forEach((name, index) => {
    // Supabase's own refusal has no "error", so this also catches JWT checking left on.
    const wrong = functions.slice(index * 2, index * 2 + 2).find(({ status, text }) => status !== 401 || !/"error"\s*:\s*"unauthorized"/.test(text));
    const why = wrong && ({
      401: "Supabase is checking sign-ins in front of it. Deploy it with JWT verification off.",
      404: "It isn't deployed.",
      500: "It can't read the database. Check that every file in supabase/migrations was applied.",
    }[wrong.status] ?? `It returned ${wrong.status || wrong.text}.`);
    report(!wrong, `${name} is deployed and refuses strangers`, why);
  });
  if (filled(appUrl)) {
    const app = await get(appUrl);
    report(app.status === 200 && app.text.includes("<title>Morsel</title>"), "Your app is live", `${appUrl} returned ${app.status || app.text}.`);
  } else {
    console.log("--   No app address yet. Add it with: node scripts/setup.mjs config --app-url https://...");
  }
  console.log(bad > 0 ? `\n${bad} to fix.` : filled(appUrl) ? "\nAll good." : "\nGood so far. The app comes next.");
  // Not process.exit(), which crashes Node on Windows while the connections above are closing.
  process.exitCode = bad === 0 ? 0 : 1;
}

switch (command) {
  case "config":
    saveConfig();
    break;
  case "sql":
    setupSql();
    break;
  case "task":
    needConfig();
    console.log(`${readFileSync(TASK_PROMPT, "utf8").trim()}\n\n--- end of the prompt ---\nAllowed domain: ${new URL(config.supabaseUrl).hostname}\nTools: Bash, Read, Glob, Grep, WebSearch\nConnectors: none. They're added by default, so remove every one.`);
    break;
  case "check":
    await check();
    break;
  case "import-token": {
    const token = randomBytes(32).toString("hex");
    mkdirSync(new URL("../data/secrets/", import.meta.url), { recursive: true });
    writeFileSync(new URL("../data/secrets/import-token.txt", import.meta.url), token, { mode: 0o600 });
    console.log(`-- The token is in data/secrets/import-token.txt, which Git ignores. This is only its fingerprint.
insert into public.api_tokens (name, token_sha256, expires_at, user_id)
select 'import', '${createHash("sha256").update(token).digest("hex")}', now() + interval '1 hour', user_id from public.profile limit 1
on conflict (name) do update set token_sha256 = excluded.token_sha256, expires_at = excluded.expires_at, user_id = excluded.user_id;`);
    break;
  }
  case "ready":
    needConfig();
    break;
  case "env":
    needConfig();
    console.log(`PROJECT_REF=${projectRef()}\nSUPABASE_PUBLISHABLE_KEY=${config.supabasePublishableKey}`);
    break;
  default:
    console.log(USAGE);
    if (command) process.exit(1);
}
