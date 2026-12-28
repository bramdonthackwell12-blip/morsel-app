# Backups and restore

Supabase's free plan keeps no backups, so Morsel can make its own. It's optional, and nothing
runs until you turn it on. This page covers how to do that, what the nightly backup holds, the secrets it needs, how to restore into a fresh Supabase
project, and the check list that proves a restore is complete.

A copy of this page sits in the backup repo as `RESTORE.md`, next to the restore script,
so the backups can still be restored if this repo is lost.

## Turn it on

You need PowerShell and the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`.

1. Make a second **private** repo named `morsel-backups` in the same GitHub account, with a README
   so it isn't empty. The dumps aren't encrypted, and hold your diary and your password's hash,
   so never make that repo public. Your copy of Morsel has to be private too, because the logs of these runs
   follow the repo's visibility.
2. Run `scripts/backup/setup-secrets.ps1` as described under [Secrets](#secrets).
3. In your Morsel repo, open **Settings → Secrets and variables → Actions → Variables** and add
   `MORSEL_BACKUPS` with the value `on`.
4. Start **Actions → Backup → Run workflow** once, and check that it goes green.

## What runs, and when

The **Backup** workflow (`.github/workflows/backup.yml`) runs every night at 11:17 UTC
(3:17 am Pacific in winter, 4:17 am in summer), though GitHub often starts it hours late.
It also runs whenever you start it from the Actions tab. Each run:

1. Dumps the database with `pg_dump` 17 through the Session pooler.
2. Refuses the dump if it's empty, or if it shrank sharply since the last one: more than
   20% fewer bytes, or a table or the kcal total down by more than 10% (5 rows at least).
   A refused dump saves nothing and deletes nothing, the run turns red, and GitHub emails
   you. If you expected the drop, for example after deleting test data, start the
   workflow by hand with **force** ticked.
3. Pushes the dump to the private repo `morsel-backups` as
   `dumps/YYYY-MM-DD/` (the UTC date), then keeps 7 daily, 4 weekly and 12 monthly dumps
   there. A dump that drops out of that set leaves the folder, but git history still
   has it.
4. On Sundays, and on a manual run unless you untick **drill**, runs the restore drill:
   the new dump is restored into a throwaway Supabase database on the runner and
   compared against its check list.

Its queries also count as the "database activity" that stops Supabase pausing the free
project after a quiet week, and it calls the REST API once as well. That has been enough
so far to keep the project awake.

It all runs on GitHub Actions' free minutes. The first nightly run took under a minute and
its drill under 2, so a month uses a small part of a free account's 2,000 minutes.

### What a dump folder holds

| File | Holds |
|---|---|
| `pre.sql` | `create extension` for each extension production uses, such as `pg_cron` and `pg_net` |
| `auth.sql` | The rows of `auth.users` and `auth.identities`, so every row keeps its owner and your password still works |
| `public.sql` | Schema and data of the `public` schema: tables, functions, policies, grants and every row |
| `post.sql` | What lives outside `public`: the signup trigger on `auth.users`, the tables the app gets live updates from, and the Cron jobs |
| `checks.sql` | The check list query, as it was when this dump was taken |
| `checks.txt` | The check list as production gave it at that moment. The counts are taken before and after the dump, and the dump is taken again if they differ |
| `info.txt` | When it was taken, the server and `pg_dump` versions, and the `morsel` commit |
| `SHA256SUMS` | Checksums. The restore refuses a damaged dump |

### What the backup doesn't hold

You redo these by hand after a restore. The steps below cover each one.

- **Edge Function code.** It lives in `supabase/functions` in this repo.
- **Edge Function secrets:** `USDA_API_KEY`, `ROUTINE_FIRE_URL` and `ROUTINE_FIRE_TOKEN`.
  `SUPABASE_URL`, `SUPABASE_SECRET_KEYS` and `SUPABASE_SERVICE_ROLE_KEY` are provided by every project.
- **Vault secrets** (`project_url`, `dispatch_secret`, `push_key`). Vault can't move between
  projects, so the new one makes its own. Because `push_key` signs notifications, turn them off
  and on again under **More** once you've restored.
- **Auth settings**, such as sign-ups being off.
- **API keys.** A new project gets new ones.
- **Migration history** (`supabase_migrations`). This repo's `supabase/migrations` folder
  is the record.
- Storage, which Morsel doesn't use. It had no buckets when the backup was set up.

## Secrets

These go under **morsel → Settings → Secrets and variables → Actions → Repository
secrets**. They never go in the repo, and nobody else should hold them.

| Secret | Value | Used by |
|---|---|---|
| `SUPABASE_DB_URL` | The **Session pooler** connection string of your project, with the database password filled in | Backup |
| `BACKUP_DEPLOY_KEY` | The private half of an SSH key. Its public half is a deploy key with write access on `morsel-backups` | Backup, Restore |
| `RESTORE_DB_URL` | Only during a restore: the new project's Session pooler string. Delete it afterwards | Restore |

The script `scripts/backup/setup-secrets.ps1` sets the first two from your PC. Run it in
PowerShell from the repo root:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\backup\setup-secrets.ps1
```

It makes the SSH key, adds it as the deploy key, saves the private half as
`BACKUP_DEPLOY_KEY` and deletes the key files. Then it asks you to paste the connection
string, checks it for the usual mistakes, and saves it as `SUPABASE_DB_URL`. Running it
again replaces both. Delete the old deploy key afterwards, as it reminds you. To replace
only the connection string, add `-DatabaseUrlOnly`.

**Getting the connection string:** in Supabase, open the project, press **Connect** at
the top, choose **Session pooler**, and copy the URI. Put your database password in place
of `[YOUR-PASSWORD]`, brackets included. If you don't know it, reset it under **Project Settings → Database**.
The app doesn't use that password, so resetting it is safe. If the password has symbols
such as `@ : / ? #`, either percent-encode them or reset it to letters and digits.
GitHub's runners have no IPv6, so the direct connection (`db.<ref>.supabase.co`) doesn't
work from them, and `pg_dump` can't use the Transaction pooler on port 6543. The backup
says so if you paste either one.

This password is the most powerful secret in the project, because it can read and change
everything. It lives only in GitHub Actions secrets. The deploy key can only touch
`morsel-backups`.

## Restore into a fresh Supabase project

Use this if the `morsel` project is lost or damaged. Restoring always goes into a new,
empty project. The restore script refuses the production project, and any database that
already has Morsel's tables.

### 1. Make the new project

1. In Supabase, create a project on the free plan, in the region nearest you. The free
   plan allows two active projects, so pause an old one first if both slots are taken.
2. Note its reference, the `<ref>` in `https://<ref>.supabase.co`. These steps call it
   `NEWREF`.
3. Press **Connect**, choose **Session pooler**, and copy the URI with the database
   password you just set.

### 2. Restore the data

**From GitHub Actions** (no tools needed on your PC):

1. Add the new project's Session pooler URI as the secret `RESTORE_DB_URL`, in the same
   place as the others, or from a terminal:
   ```powershell
   gh secret set RESTORE_DB_URL
   ```
2. On GitHub, open **morsel → Actions → Restore → Run workflow**. Set **target** to
   `new-project`, leave **dump** empty for the newest one (or give a folder name such as
   `2026-12-13`), and set **project_url** to `https://NEWREF.supabase.co`.
3. Wait for it to go green. It checks the dump's checksums, loads everything in one
   transaction, makes new Vault secrets, and compares the check list. Any error undoes
   the whole load, so you can fix the cause and run it again.

**From any Linux shell** with `psql` 17 or newer, such as WSL or a Docker container:

```bash
git clone git@github.com:YOU/morsel-backups.git
cd morsel-backups
bash tools/restore.sh dumps/2026-12-13 "postgresql://postgres.NEWREF:PASSWORD@...pooler.supabase.com:5432/postgres" https://NEWREF.supabase.co
```

It prints `Restore matches: all N checks agree.` when it's done.

### 3. Compare the check list

The restore compares the new project against `checks.txt`, which is what production held
when that dump was taken, and fails if anything differs. You can also compare by hand:
paste `scripts/backup/checks.sql` into the SQL Editor of both projects.

| Check | Line in `checks.txt` | Should be |
|---|---|---|
| Diary rows, voided included | `check\|food_entries\|…` | Equal |
| Inbox entries | `check\|inputs\|…` | Equal |
| Imported servings | `check\|imported_servings\|…` | Equal |
| Targets | `check\|targets\|…` | Equal |
| Corrections | `check\|corrections\|…` | Equal |
| Total kcal of entries not voided | `check\|kcal_not_voided\|…` | Equal, to the last decimal |
| Logins | `auth\|users\|…` and `auth\|identities\|…` | Equal |
| Every other table | `table\|<name>\|…` | Equal |

If production is still running and you logged food after the dump, production will be
ahead by those entries. The restored copy should match `checks.txt` exactly.

### 4. Bring the rest of the project back

1. **Auth:** under **Authentication → Sign In / Providers**, turn off **Allow new users to
   sign up**. Your login works with the same email and password, because its password
   hash was restored.
2. **Edge Functions:** deploy all seven with `npx supabase@3 functions deploy --yes`, as in
   SETUP.md.
3. **Edge Function secrets:** under **Edge Functions → Secrets**, add `USDA_API_KEY`,
   `ROUTINE_FIRE_URL` and `ROUTINE_FIRE_TOKEN`, with the same values as before. The last
   two come from the cloud task's API trigger.
4. **Point the code at the new project:** `node scripts/setup.mjs config --url
   https://NEWREF.supabase.co --key <its publishable key>`. Commit and push that, then deploy the
   app with `npx wrangler deploy` from the repo root.
5. **Cloud task:** in the `morsel` cloud environment, change **Allowed domains** to the new
   project's host. Afterwards, confirm the task still has no connectors.
6. **Shortcut:** change the Shortcut's URL to the new project. Its token still works,
   because the token's hash was restored. To be safe, make a new one under **More**,
   which also turns the old one off.
7. **Backups:** run the setup script with `-DatabaseUrlOnly` and paste the new project's
   Session pooler string. Delete `RESTORE_DB_URL`. Then run **Backup** by hand and check it goes green.
8. **Check it end to end:** log a meal, then watch it get processed. Cron calls `dispatch`
   every five minutes through the new Vault secrets.
9. Once all of that works, delete or pause the old project if it still exists.

## The restore drill

The drill is the same restore, aimed at a throwaway database. The **Restore** workflow
starts a local Supabase stack on the GitHub runner with the Supabase CLI, running only
Postgres and Auth, which migrates the auth schema as a new project would. It loads the
newest dump with `restore.sh` and compares the check list. Cron in the drill gets a dead
address, so it can't call anything.

It runs on Sundays after the backup, and on manual runs. To run one by itself, open
**Actions → Restore → Run workflow** with target `drill`. A red drill means the backups
can't be trusted until it's fixed, even if the backup itself went green.

A third workflow, **Backup test** (`backup-test.yml`), needs no secrets. It builds a local
stack from this repo's migrations, adds a fake user and a few rows, dumps it with
`dump.sh`, restores that into a second fresh stack, and checks the trigger, Cron job,
Vault secrets and live-update tables survived. It runs on any pull request or push to
`main` that touches the backup scripts or `supabase/migrations`, because a new migration
can break a restore before any real backup shows it.
