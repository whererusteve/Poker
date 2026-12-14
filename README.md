# Poker
A non biased poker app for homies

No-Limit Hold'em, arcade style in neon synthwave, with a provably fair dealer, a broadcast booth, custom music, avatars and tradeable totems.

**Status:** Phase 2, "Arcade Table", is built. You can play the Arcade Ladder, a Sit & Go or a heads-up duel against bots in the browser, on a phone or a laptop, with placeholder art and placeholder bot writing. Phase 1, "The Honest Dealer", sits underneath it: the rules engine, the shuffle and the fairness proof. Phase 3 (the booth: announcer, commentary and music) is next. See the [roadmap](docs/PROJECT_PLAN.md#13-roadmap).

## Read

- [Project plan](docs/PROJECT_PLAN.md)
- [How the dealer stays honest](docs/FAIRNESS.md) and the latest [fairness report](reports/fairness-report.md)
- [Booth script and recording spec](docs/SOUNDBITES.md)
- [Style tile](docs/design/STYLE_TILE.md): the neon synthwave look

## Play it

You need **Node.js 22** (free, from [nodejs.org](https://nodejs.org)). Then open a terminal in this folder and run:

```
npm install
npm run dev
```

`npm install` downloads the tools the project uses (one time only). `npm run dev` starts the game and prints a link: open the `Local` one in your browser. To play on your phone, connect it to the same Wi-Fi and open the `Network` link instead.

While `npm run dev` is running, any change you save (to the bot file, say) shows up in the game straight away.

On a keyboard: **F** fold, **C** check or call, **R** bet or raise, **A** all in, **Enter** to confirm, **Esc** to back out.

| Command | What it does |
|---|---|
| `npm run dev` | Play in the browser, with changes showing up as you save |
| `npm run build` | Builds the finished game into `apps/client/dist`, ready to put on a website |
| `npm run play` | The text version in the terminal. After a hand, type `v` to check that hand's deal was honest. |
| `npm run play -- --bots 2` | A smaller table. The extra `--` passes the option through to the game. |
| `npm run play -- --fast` | No pauses between the bots' moves |
| `npm test` | Runs every rules, fairness, bot and content test (about 10 seconds), and checks your content files |
| `npm run e2e` | Builds the game and plays it in a real browser, phone-sized and laptop-sized (about a minute) |
| `npm run fairness` | Writes a fresh [fairness report](reports/fairness-report.md) from a million shuffles (about a minute) |
| `npm run typecheck` | Checks the code for mistakes without running it |

## Write the bots

The bots' names, ring names, bios, taunts and play styles live in [`content/bots.yaml`](content/bots.yaml), and the ladder order lives in [`content/ladder.yaml`](content/ladder.yaml). Both are yours. Everything in them now is placeholder text, and the taunt lists are empty, waiting for your lines.

They're written in YAML, a plain-text format made for people. The top of `bots.yaml` explains every field. The three rules that matter:

- **Indent with spaces, never tabs.** Indentation is how YAML knows what belongs to what.
- **Lists start with a dash.** Each taunt is a line starting with `- `.
- **Wrap a line in "double quotes"** if it contains a colon or a `#`.

If something's off, the game doesn't crash. It opens a screen listing each problem in plain words, such as *bot #2 (The Rock): "play: looseness" should be a number from 0 to 1, got 2*. `npm test` runs the same check.

## What's where

```
content/              YOUR files: bot personalities and the ladder
apps/client/          the game you see: table, screens, settings
  src/game/             the match controller (turns engine events into what's on screen)
  src/ui/               the screens and the table
  src/styles/           the neon look
  e2e/                  browser tests that play the built game
packages/engine/      the rules brain: shuffle, deal, betting, side pots, hand ranking, bots
  src/                  the engine itself, with plain-English notes throughout
  test/                 the tests that prove it works
  cli/play.ts           the terminal game
scripts/              the fairness report, and a separate Python checker for "verify this hand"
reports/              the latest fairness report
docs/                 the plan, the fairness write-up, the booth script, the design
.github/workflows/    automatic checks that run on every change (tests only; nothing is published)
```
