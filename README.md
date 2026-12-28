<!-- Once the video is up, link it under the first paragraph. -->
<p align="center">
  <a href="https://bramdonthackwell12-blip.github.io/morsel-app/"><img src="docs/media/hero.png" alt="Morsel: say what you ate. Three screens of the app, showing the day, one food's sources, and a year of trends." width="100%"></a>
</p>

<p align="center">
  <a href="https://github.com/bramdonthackwell12-blip/morsel-app/actions/workflows/ci.yml"><img src="https://github.com/bramdonthackwell12-blip/morsel-app/actions/workflows/ci.yml/badge.svg" alt="Tests"></a>
  <a href="https://github.com/bramdonthackwell12-blip/morsel-app/actions/workflows/setup-test.yml"><img src="https://github.com/bramdonthackwell12-blip/morsel-app/actions/workflows/setup-test.yml/badge.svg" alt="Setup rehearsal"></a>
  <img src="https://img.shields.io/badge/running_cost-%240_beyond_Claude-a84e2e" alt="Running cost: $0 beyond a Claude plan">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0b6a93" alt="MIT license"></a>
</p>

<h3 align="center">
  <a href="https://bramdonthackwell12-blip.github.io/morsel-app/demo/">Try the live demo</a> &nbsp;·&nbsp;
  <a href="SETUP.md">Set up your own</a> &nbsp;·&nbsp;
  <a href="docs/ARCHITECTURE.md">How it works</a> &nbsp;·&nbsp;
  <a href="https://bramdonthackwell12-blip.github.io/morsel-app/">The story</a>
</h3>

**Morsel is a nutrition tracker you talk to.** Hold your iPhone's Action Button, say "two eggs and toast with butter",
and put the phone away. Claude Code reads it in the background, looks each food up, and files it in your own database
with calories, macros, vitamins and minerals: more than 60 nutrients in all.

No extra subscription, no ads and no barcode hunting. It runs on free plans, on top of the Claude plan you already have.

<table>
<tr>
<td width="34%" valign="top"><img src="docs/media/morsel-demo.gif" alt="A dinner is logged, analyzed and opened, then trends, nutrients and the weekly review" width="100%"></td>
<td valign="top">

### What it does

- 🎙️ **Log by voice** from the Action Button, or type in the app
- 🧠 **Understands how you talk:** "half a chicken bowl, no cheese", "last night I had three slices"
- 🔎 **Real sources:** USDA, Open Food Facts and 59 restaurant menu items, then the web
- 🧾 **Shows its work:** every food says where its numbers came from and what was assumed
- 📈 **Trends** by day, week, month and year, with averages from finished days only
- 🧪 **More than 60 nutrients,** and it says so when there isn't enough data to judge one
- 📝 **A short weekly review** on Mondays, with one thing to try
- 🍲 **Saved meals:** "save these as chicken bowl", then just say "chicken bowl"
- 🔔 **Few notifications:** a day that looks short, a log that's stuck, and your weekly review
- 📶 **Works with no signal** in the app: logs wait on the phone and send themselves
- 🌙 **Dark mode,** and it installs from Safari with no App Store

</td>
</tr>
</table>

## See it

<p align="center">
  <img src="docs/media/today-light.png" width="160" alt="Today: a calorie ring, macros and meals">
  <img src="docs/media/entry-light.png" width="160" alt="A food's calories, source and assumption">
  <img src="docs/media/trends-light.png" width="160" alt="A year of calories and macros by month">
  <img src="docs/media/nutrients-light.png" width="160" alt="Nutrients that are over a limit or low">
  <img src="docs/media/review-light.png" width="160" alt="A weekly review with one thing to try">
  <br>
  <img src="docs/media/today-dark.png" width="160" alt="Today in dark mode">
  <img src="docs/media/diary-dark.png" width="160" alt="The diary in dark mode">
  <img src="docs/media/trends-dark.png" width="160" alt="Trends in dark mode">
  <img src="docs/media/nutrients-dark.png" width="160" alt="Nutrients in dark mode">
  <img src="docs/media/log-light.png" width="160" alt="Logging a meal">
</p>

The pictures use made-up data. The [live demo](https://bramdonthackwell12-blip.github.io/morsel-app/demo/) runs in your browser and saves nothing.

## Set it up with your coding agent

Open Claude Code, Codex, Cursor or another agent in an empty folder and paste this:

```text
Set up my own copy of Morsel from https://github.com/bramdonthackwell12-blip/morsel-app
Read AGENTS.md and SETUP.md first, then go through SETUP.md step by step.
Do every step marked AGENT yourself. For each step marked YOU, stop, tell me exactly what to
click, and wait until I say it's done. Never ask me to paste a password, secret key or token into
this chat. After each step, run its check and don't go on until it passes.
```

Plan on an hour or more, most of it making free accounts. You need a paid Claude plan with Claude Code on the web, plus free
accounts at GitHub, Supabase, Cloudflare and the USDA. Prefer to do it by hand? [SETUP.md](SETUP.md) has every step.

You can also hand your agent [morsel-showcase.html](morsel-showcase.html). It's one file with the whole guide inside, as plain text.

## How it works

```mermaid
flowchart TB
  A["🎙️ You say a meal"] --> B[("Supabase<br/>your exact words")]
  B -->|"checked every 5 min"| C["Claude Code<br/>cloud task"]
  C -->|"which food, how much"| D["Your server<br/>does the sums"]
  D --> E["📱 Your diary<br/>updates by itself"]
```

- **A model never does the arithmetic.** Claude picks the food and the amount. Ordinary code multiplies, so the numbers don't wander.
- **Unknown is not zero.** Labels skip most vitamins. Morsel says how many of your foods had a number, so a gap never looks like a deficiency.
- **Claude gets one door.** It never holds a database key, only a short list of commands and a token that dies when its run ends.
- **It cleans up after itself.** A guess gets one second look later. A real label replaces it everywhere, and nobody has to review anything.

The app is React, TypeScript and Tailwind on Cloudflare Workers. The backend is Supabase: Postgres with row-level security, seven Edge
Functions and Cron. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), including how to [swap Claude for another agent](docs/ARCHITECTURE.md#swap-the-brain).

## How it was built

Claude Code wrote it, over 57 days, from this first message:

> I am tired of paying for their premium features, and I feel like, given an AI model, it could very easily replicate what they do.

| | |
|---|---|
| **Day 1** | A written plan before any code, then the database |
| **Day 2** | The app, the server functions and the Action Button. The first voice log to get through saves the wrong words |
| **Day 3** | "Its working now!" The first real meal, about 30 hours after the first message |
| **Day 5** | 78 days of history come over from Cronometer |
| **Day 7** | Plain USDA foods fill in the vitamins that labels leave out |
| **Day 43** | A nightly backup, with a restore that was really tested |
| **Day 49** | Saved meals |
| **Day 51** | It remembers your usual foods, and learns restaurant menus |
| **Day 55** | The "Check this" label goes, because nobody was going to check. It takes a second look itself |
| **Day 56** | Dark mode, meals made by hand, and logging to a past day |
| **Day 57** | The weekly review |

The [showcase page](https://bramdonthackwell12-blip.github.io/morsel-app/) has the full diary, misses included. A video about the build is on its way to
[YouTube](https://www.youtube.com/@BrandonThackwell).

## Tested

Every change runs more than 360 automated checks: the code, the scripts, the database's security, and every screen in both WebKit and
Chromium. A separate [setup rehearsal](.github/workflows/setup-test.yml) follows the guide's database steps on an empty Supabase project, then
takes one meal to the diary, with a script standing in for Claude. The Cloudflare, Claude and iPhone steps need real accounts, so they aren't
part of it.

## Questions

<details>
<summary><b>What does it cost?</b></summary>

Nothing beyond your Claude plan. Supabase, Cloudflare, USDA and Open Food Facts are all free at this size. Claude's runs count toward
your plan's normal usage, and only happen when you've logged something, plus one on Mondays.
</details>

<details>
<summary><b>How long does a meal take to show up?</b></summary>

Your words show at once. Claude starts five to ten minutes after you stop logging, and takes under a minute. **Process now** skips the wait.
</details>

<details>
<summary><b>How accurate is it?</b></summary>

It uses the same public sources other trackers build on, and says when something is an estimate. The goal is a full week within about 10% of a paid
tracker, side by side. That test hasn't been run yet, so treat the numbers as a good guide. It isn't medical advice.
</details>

<details>
<summary><b>Does it work on Android?</b></summary>

The app runs in any modern browser. The Action Button part is an iPhone Shortcut. Anything that can send a web request with a token can log a meal.
It has only been used daily on an iPhone.
</details>

<details>
<summary><b>Where does my data go?</b></summary>

To your own Supabase project. Claude reads your logs, so they pass through Anthropic and stay in that run's transcript. Food names are looked up
at the USDA and Open Food Facts, and sometimes searched on the web. Voice typing uses your phone's or
browser's own speech service, which may send the audio to its maker. Nothing comes to the author.
</details>

<details>
<summary><b>Can I bring my Cronometer history?</b></summary>

Yes, from its CSV export. See the extras in [SETUP.md](SETUP.md#8-optional-extras).
</details>

<details>
<summary><b>Barcodes and photos?</b></summary>

No. You say the brand, and it looks up the label. A photo can't show oil or portion size.
</details>

## Contributing

Issues and pull requests are welcome. Start with [AGENTS.md](AGENTS.md), which is as useful to people as it is to agents. Restaurant menus
from official nutrition guides, and trying another agent as the daily reader, would help most. Never put your own diary in an issue.

## Credits

Food data comes from [USDA FoodData Central](https://fdc.nal.usda.gov) (public domain) and [Open Food Facts](https://world.openfoodfacts.org)
([ODbL](https://opendatacommons.org/licenses/odbl/1-0/)). Morsel isn't affiliated with Anthropic, Cronometer or any restaurant it has numbers for.

[MIT](LICENSE) © Brandon Thackwell. Built with [Claude Code](https://claude.com/claude-code).
