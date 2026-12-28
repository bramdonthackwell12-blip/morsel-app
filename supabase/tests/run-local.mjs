// Builds a throwaway Postgres on this computer from the project's migrations and runs the SQL
// tests on it, so a change is proven before it reaches the real database. It does that twice,
// because older Supabase projects open every new table to the app by default and new ones open none.
// Takes about 15 seconds:
//   node supabase/tests/run-local.mjs
// The parts Supabase provides are stand-ins: sign-ins, Vault, Cron and web requests.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = process.argv[2] ?? fileURLToPath(new URL("../..", import.meta.url));
const tests = ["runs.sql", "security.sql"].map((file) => join(root, "supabase/tests", file));
const require = createRequire(new URL("../../web/package.json", import.meta.url));
const { PGlite } = await import(pathToFileURL(require.resolve("@electric-sql/pglite")).href);

let failed = false;
for (const opensTables of [false, true]) {
  console.log(`\n#### A project that ${opensTables ? "opens every new table by default, as older ones do" : "opens nothing by default, as new ones do"}`);
  const pg = await PGlite.create();
  await pg.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema vault; create schema net; create schema cron; create schema extensions;
create function extensions.gen_random_bytes(n integer) returns bytea language sql as $$ select decode(string_agg(md5(random()::text || g::text), ''), 'hex') from generate_series(1, (n + 15) / 16) g $$;
create function extensions.digest(t text, a text) returns bytea language sql immutable as $$ select sha256(convert_to(t, 'utf8')) $$;
create table auth.users (id uuid primary key, aud text, role text, email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
create table vault.secrets (id uuid default gen_random_uuid(), name text unique, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(s text, n text default null, d text default '') returns uuid language sql as $$ insert into vault.secrets (name, secret) values (n, s) returning id $$;
create table net.http_request_queue (id bigserial, url text, body bytea);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 1000) returns bigint language sql as $$ insert into net.http_request_queue (url, body) values (url, convert_to(body::text, 'utf8')) returning id $$;
create table cron.job (jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n; select true $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
create publication supabase_realtime;
`);
  // Supabase's own admin isn't a superuser, so a migration can be refused there that a superuser
  // would get away with. This owner has the same limits.
  await pg.exec(`
create role authenticator noinherit login;
grant anon, authenticated, service_role to authenticator;
create role owner createrole bypassrls login;
grant anon, authenticated, service_role to owner with admin option;
grant all on schema public, auth, vault, net, cron, extensions to owner with grant option;
grant all on all tables in schema auth, vault, net, cron to owner with grant option;
grant all on all sequences in schema net to owner;
grant execute on all functions in schema auth, vault, net, cron, extensions to owner with grant option;
alter publication supabase_realtime owner to owner;
${opensTables ? `alter default privileges for role owner in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges for role owner in schema public grant all on functions to anon, authenticated, service_role;` : ""}
grant create on database postgres to owner;
set role owner;
`);
  const dir = join(root, "supabase/migrations");
  for (const file of readdirSync(dir).sort()) {
    const sql = readFileSync(join(dir, file), "utf8").replace(/(create|drop) extension[^;]*;/gi, "");
    try {
      await pg.exec(sql);
    } catch (err) {
      failed = true;
      console.log(`Migration ${file} failed: ${err.message}`);
    }
  }

  // Each test ends by raising its report, which also undoes everything it did.
  for (const file of tests) {
    let report = "ended without a report";
    try {
      await pg.exec(readFileSync(file, "utf8"));
    } catch (err) {
      report = err.message;
    }
    console.log(`== ${file.split(/[\\/]/).pop()}\n${report}`);
    // Each line says what it wants, such as "(want 0)", and what it got comes just before that.
    const wrong = report.split("\n").filter((line) => {
      const want = line.match(/\(want ([^,)]+)/)?.[1];
      return /FAIL/.test(line) || (want === "none" && !/: none \(/.test(line)) || (/^\d+$/.test(want ?? "") && !line.match(/\d+(?=[^()]*\(want)/g)?.includes(want));
    });
    if (!report.startsWith("REPORT") || wrong.length > 0) {
      failed = true;
      console.log(`NOT AS WANTED:\n${wrong.join("\n") || report}`);
    }
  }
  await pg.close();
}
process.exit(failed ? 1 : 0);
