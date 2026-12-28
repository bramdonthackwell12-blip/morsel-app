# How Morsel works

You say a meal. A few minutes later it's in your diary with calories, macros and vitamins, even with your
computer off.

```mermaid
flowchart LR
  subgraph phone["Your phone"]
    A["Action Button<br/>say it"]
    B["Morsel app<br/>type it, see it"]
  end
  subgraph supabase["Supabase, free plan"]
    C[("inputs<br/>your exact words")]
    D["Cron<br/>every 5 minutes"]
    E["agent-api<br/>the only door"]
    F[("food_entries<br/>your diary")]
  end
  G["Claude Code<br/>cloud task"]
  H["USDA and<br/>Open Food Facts"]

  A -->|one-purpose token| C
  B -->|your login| C
  D -->|anything waiting?| G
  G <-->|one-run token| E
  E --> H
  E --> F
  F -->|live update| B
```

## One meal, start to finish

1. You say "two eggs and toast with butter". Your exact words land in `inputs`, with your local date and time.
2. The app shows them at once as a waiting card. They aren't in your totals yet.
3. Every five minutes, a line of SQL looks for waiting entries. When there's one and you've stopped logging
   for five minutes, it calls `dispatch`. Otherwise nothing runs and nothing is spent.
4. `dispatch` opens a run, makes a token that only works for that run, and starts the Claude Code task with it.
5. Claude claims the entry and splits it into foods. It checks what you've eaten before, then restaurant menus, then USDA
   and Open Food Facts, then the web. If all of that fails it makes an estimate and says so.
6. For a food in a database, Claude sends its ID and an amount. For a label or a menu, it copies the printed
   numbers. **The server does every sum either way**, checks calories against
   protein, carbs and fat, and saves the lot in one transaction.
7. The app updates by itself. Each food shows its source and what was assumed.

A run takes about 40 seconds. The wait you notice is the five to ten minutes before it, and **Process now** skips that.

## The decisions that matter

**A model never does the arithmetic.** It decides that you had two eggs and that a scrambled egg is 61 g. `nutrition.ts`
multiplies. The same food and amount always give the same answer.

**Unknown is not zero.** Labels skip most vitamins. Morsel stores nothing for those, and every report says how many
of your foods had a number. "Vitamin K looks low" and "most of your foods don't list vitamin K" are different facts.

**The agent gets one door.** `agent-api` lists every operation the task may do. There's no key for it to leak, its token
dies with the run, and it can't delete a table even if a web page tells it to.

**It cleans up after itself.** A guess gets one second look on a later run. If a real label turns up, it replaces the
guess everywhere. If not, the estimate stays and is never touched again, so numbers don't drift.

**Half-logged days don't count.** A day under 60% of your calorie target is left out of averages until you fill it in.
Otherwise forgetting dinner looks like a diet.

**The day ends at 4 am.** A midnight snack belongs to the day you're still awake in.

**Your words are hard to lose.** A log made in the app is saved on the phone first and sent when there's signal. The
Action Button needs signal, so its Shortcut leaves a copy on the clipboard. A log Claude can't read is tried three
times, then shown to you.

## The weekly review

On Mondays from 10 am, the same Cron tick starts a second kind of run. `week.ts` works out the facts: averages, what was
over or low, and which foods did it. Claude chooses what matters and writes a headline, two to four
points and one thing to try. The server refuses the review if it contains any figure that isn't in those facts.

## What's in the database

The main tables:

| Table | Holds |
|---|---|
| `inputs` | Everything you said, word for word, and what became of it |
| `food_entries` | The diary. All nutrients sit in one JSON column keyed by USDA ID, and the main five also have real columns |
| `foods` | Foods already looked up, and 59 restaurant menu items |
| `saved_meals`, `saved_meal_items` | "Chicken bowl", with its foods and amounts |
| `food_aliases` | What a phrase always means: "my usual shake is the bottle" |
| `targets` | Your targets, dated, so changing one doesn't rewrite the past |
| `day_status` | Days you've counted or left out by hand |
| `agent_runs`, `corrections` | What each run did, and what a second look or an edit by hand replaced |
| `insights` | Weekly reviews |
| `alerts`, `push_subscriptions` | Notifications |

Row-level security is on for every table. `supabase/tests/security.sql` signs in as two people and checks that
one can't see or change the other's log, diary or meals. It also checks that every table, later ones included, has
row-level security and is closed to anyone signed out.

## Swap the brain

The daily reader is a Claude Code scheduled task, but the rest of Morsel doesn't care who does the reading. The contract is small:

1. `dispatch` sends a `POST` to `ROUTINE_FIRE_URL` with `Authorization: Bearer <ROUTINE_FIRE_TOKEN>` and the body
   `{"text": "{\"mode\": \"process-inbox\", \"run_id\": \"…\", \"token\": \"…\"}"}`.
2. Whatever answers runs the repo with that JSON: `node agent/api.mjs start '<the JSON>'`, then follows
   `.claude/skills/<mode>/SKILL.md`, and ends with `finish`.
3. It needs a shell, web search, and network access to your Supabase address. The token lasts 45 minutes, but the run has to
   start within 5 and never go quiet for 10, or Morsel gives its meals to another run.

So a small web service that starts another agent will do. Nobody has tried one yet. If you do, please open a pull request.

## What it costs to run

Nothing beyond the Claude plan. One person's diary uses a sliver of Supabase's free 500 MB, the app is a handful of static
files on Cloudflare, and USDA and Open Food Facts are free. Claude runs count toward your plan's normal usage, and only happen
when you've logged something, plus one on Mondays.
