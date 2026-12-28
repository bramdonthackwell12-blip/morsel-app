# Set Morsel up

Plan on an hour or more, most of it making accounts. When you're done you have your own copy: your database,
your app address, your cloud task. Nothing is shared with anyone else's.

**The easy way:** open your coding agent (Claude Code, Codex, Cursor or another) in an empty folder and paste this:

```text
Set up my own copy of Morsel from https://github.com/bramdonthackwell12-blip/morsel-app
Read AGENTS.md and SETUP.md first, then go through SETUP.md step by step.
Do every step marked AGENT yourself. For each step marked YOU, stop, tell me exactly what to
click, and wait until I say it's done. Never ask me to paste a password, secret key or token into
this chat. After each step, run its check and don't go on until it passes.
```

**Notes for the agent:** each step has a check. If one fails, fix that before the next step, because later
steps depend on it. `node scripts/setup.mjs` with no arguments lists what the setup tool can do. Commands
are for the repo root. On Windows, use Git Bash. In PowerShell, type `npm.cmd` and `npx.cmd` instead of `npm` and
`npx`, because Windows blocks the short names by default.

## What you need

| | Used for | Cost |
|---|---|---|
| A paid Claude plan with Claude Code on the web | Reading your meals. Runs in the cloud, with your computer off | What you already pay |
| [GitHub](https://github.com) | Your private copy of this code | Free |
| [Supabase](https://supabase.com) | Database, sign-in and server functions | Free plan |
| [Cloudflare](https://dash.cloudflare.com/sign-up) | Hosting the app | Free plan |
| [A USDA FoodData Central key](https://fdc.nal.usda.gov/api-key-signup) | Looking foods up | Free |
| [Node 24](https://nodejs.org) (or 22.19 and up), and Git | Running the setup | Free |

An iPhone 15 Pro or newer has the Action Button. On other iPhones, use Back Tap. The app itself works on
any phone or computer with a browser.

Any coding agent can do the setup. The part that reads your meals every day is a Claude Code cloud task.
To use something else there, see [Swap the brain](docs/ARCHITECTURE.md#swap-the-brain).

---

## 0. Get your own copy

**YOU:** On [this repo's page](https://github.com/bramdonthackwell12-blip/morsel-app), press **Use this template → Create a new repository**. Name it `morsel` and
choose **Private**. Your food log never goes in it, but the cloud task's instructions do.

**AGENT:** Clone the new repo, then check that the code is healthy before anything is connected:

```bash
npm ci --prefix web
npm test --prefix web
node supabase/tests/run-local.mjs
```

**Check:** the unit tests pass, and the last command ends with exit code 0.

Want to see it first? Run `npm run demo --prefix web` and open the address it prints, with `/?demo=live` added.

## 1. Make the database

**YOU:** In [Supabase](https://supabase.com/dashboard), press **New project**. Name it `morsel`, let it generate the
database password, save that password in your password manager, and pick the region nearest you. Wait
until it's ready.

Then copy two values for your agent. Both are public, so they're fine to paste. **Connect**, at the top of the
project, shows them together:

1. The project's address, like `https://abcdefghijklmnopqrst.supabase.co`.
2. The **publishable** key, which starts with `sb_publishable_`. It's also under **Settings → API Keys**. Not the secret one.

**AGENT:** Save them. The setup tool refuses a secret key.

```bash
node scripts/setup.mjs config --url https://YOUR-REF.supabase.co --key sb_publishable_...
```

**YOU:** In your own terminal, in the repo's folder, sign in. It opens your browser, so it doesn't work from inside an
agent. The database password isn't needed here, only for backups later.

```bash
npx supabase@3 login
```

**AGENT:** Apply the database to the new project. Without `--remote`, these commands look for a database on this
computer instead.

```bash
npx supabase@3 link --project-ref YOUR-REF
npx supabase@3 db push --include-seed --yes --remote
```

An agent with a Supabase connector can apply the files in `supabase/migrations` in order instead, then run
`supabase/seed/restaurants.sql`.

**Check:** `npx supabase@3 migration list --remote` shows the same versions in both columns.

## 2. Make your login

**YOU:** In Supabase, open **Authentication → Users → Add user → Create new user**. Use your email and a new
password, and tick **Auto Confirm User**. Then open **Authentication → Sign In / Providers** and turn off
**Allow new users to sign up**, so nobody else can join.

**AGENT:** Ask for the person's time zone, and for daily calorie, protein, net carb and fat targets if they have
them. Then print the SQL, and run it in Supabase's **SQL Editor** (or ask them to):

```bash
node scripts/setup.mjs sql --timezone America/New_York --kcal 2000 --protein 120 --net-carbs 225 --fat 70
```

Leave out any target they don't have. Vitamins and minerals start at the FDA's Daily Values.

**Check:** run what `node scripts/setup.mjs sql --check` prints. Every row says `true`, except the calorie target if
they skipped it.

## 3. Put the server functions up

**AGENT:**

```bash
npx supabase@3 functions deploy --yes
```

This deploys all seven. `supabase/config.toml` turns Supabase's own JWT check off for each one, because they
check their own tokens. If you deploy them some other way, turn it off there too.

**YOU:** In Supabase, open **Edge Functions → Secrets** and add `USDA_API_KEY` with your key from the USDA.

**Check:** `node scripts/setup.mjs check` ends with `Good so far. The app comes next.`

## 4. Put the app online

**YOU:** In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages** once. On a new account that sets up
your `workers.dev` name, which is part of the app's address. Then sign in from your own terminal, in the repo's folder:

```bash
npx wrangler login
```

**AGENT:**

```bash
npx wrangler deploy
node scripts/setup.mjs config --app-url https://morsel.YOUR-NAME.workers.dev
```

`wrangler deploy` prints the address to use in the last line. It builds the app first, and stops if anything
that looks like a secret is in it.

**Check:** `node scripts/setup.mjs check` ends with `All good.` Then commit `morsel.config.json` and push. The cloud
task reads it from GitHub, so it has to be there.

**YOU:** Open the address in **Safari on your iPhone**, sign in, then **Share → Add to Home Screen**. Use Morsel from that
icon from now on, because notifications only work there.

## 5. Connect Claude

This is the part that reads your meals. It's a Claude Code [scheduled task](https://code.claude.com/docs/en/routines) that your
database starts when there's something to read.

**AGENT:** Print the prompt and settings to copy:

```bash
node scripts/setup.mjs task
```

**YOU:**

1. Let Claude read your private repo. Open [claude.ai/code](https://claude.ai/code) and connect GitHub if it asks. Then install the
   [Claude GitHub App](https://github.com/apps/claude/installations/new) and give it only your `morsel` repo. Without it, the repo isn't
   in the next step's list.
2. Open [claude.ai/code/routines](https://claude.ai/code/routines) and press **New task**. Paste the prompt, then choose your
   `morsel` repo and a Sonnet model.
3. Under **Cloud environment**, make a new one named `morsel`. Set **Network access** to **Limited**, put the one domain
   the command printed in **Allowed domains**, and untick **Allow package managers**. Web search still works.
4. For the trigger, choose **API** and nothing else. Your database starts this task, so it needs no schedule.
5. **Remove every connector**, under **Advanced settings**. They're all added by default, and this task needs none. It
   shouldn't be able to reach your email or files.
6. Press **Create**, and copy the token it shows. It's only shown once. The **Fire URL** is in the task's **Edit** window, beside
   **Trigger**.
7. In Supabase, open **Edge Functions → Secrets** and add both. Mind which is which:
   - `ROUTINE_FIRE_URL`: the address, starting with `https://`
   - `ROUTINE_FIRE_TOKEN`: the token

**Check:** in Morsel, press **+**, type `two eggs and a banana`, and press **Log it**. Then press **Process now** on Today.
In about a minute the card turns into two foods with calories. If it doesn't, the message under the button says why, and
so does **More → Processing**.

After that you never need the button. Morsel starts Claude by itself 5 to 10 minutes after you stop logging.

## 6. Turn on the Action Button

**YOU:** On your iPhone, in the **Shortcuts** app, make a new shortcut with one action: **Dictate Text**. In Morsel, open
**More → Action Button → Make Shortcut token**, and follow the six steps it shows. The token goes straight from
Morsel to your Shortcut, so do this on the phone.

Then open **Settings → Action Button → Shortcut** and pick it. On an iPhone without one, use **Settings →
Accessibility → Touch → Back Tap**.

**Check:** hold the button and say "a glass of milk". A notification says `Logged: a glass of milk`, and it shows on Today.

## 7. Turn on notifications

**YOU:** Open Morsel from the Home Screen icon and press **Turn on** under "Catch missed meals?". It sends three
kinds: a nudge around 10 pm when a day looks short, a note when a meal has been stuck for hours, and your
weekly review on Mondays.

**Check:** a test notification arrives right away.

## 8. Optional extras

- **Bring your Cronometer history.** Export **Daily Nutrition** and **Servings** as CSV, put them in `data/cronometer`,
  which Git ignores. Your agent runs `node scripts/import-cronometer.mjs --dry-run` to look them over, then
  `node scripts/setup.mjs import-token` and the SQL it prints, then the import without `--dry-run`.
- **Nightly backups.** Supabase's free plan keeps none, and pauses a project after a quiet week. [docs/restore.md](docs/restore.md)
  sets up a backup that helps with both.
- **Your own regular restaurants.** Add their menus to `scripts/restaurants/foods.mjs`.

## When something's wrong

| What you see | Why | Fix |
|---|---|---|
| Meals stay on "Waiting to be analyzed" | Claude isn't being started | Press **Process now**, then read **More → Processing** |
| "Claude isn't connected yet" | Step 5.7 is missing | Add both secrets in Supabase |
| "Claude refused the token" or "can't find the task" | One of the two is mistyped | In the task's **Edit** window, copy the Fire URL again or generate a new token |
| "ROUTINE_FIRE_URL must be the URL…" | The two are swapped | Swap them |
| Runs start, but nothing is saved | The cloud environment can't reach Supabase, or `morsel.config.json` wasn't pushed | Allow the domain from step 5, and push the file |
| "Not logged: Morsel didn't accept this Shortcut's token" | An old token | Make a new one under **More** |
| The Shortcut logs the words "Dictated Text" | They were typed instead of picked | In the Request Body, pick the blue **Dictated Text** bubble |
| `check` says Supabase is checking sign-ins | JWT verification is on | Deploy that function with it off |
| `permission denied for table` | A file in `supabase/migrations` wasn't applied | Run step 1's `db push` again |
| "Claude isn't answering" | Your plan's usage ran out, or there's an outage | Nothing. Meals wait, and Morsel tries again every 15 minutes |
| Every food says "Estimated" | The USDA key is missing or wrong | Check `USDA_API_KEY` in Supabase |

## Taking it down

Delete the Supabase project, the Cloudflare Worker, the scheduled task with its old runs and cloud environment, the
Shortcut, and your repo. If you turned on backups, delete `morsel-backups` too, because it holds your diary.
