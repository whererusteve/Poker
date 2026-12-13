# Poker
A non biased poker app for homies

No-Limit Hold'em, arcade style in neon synthwave, with a provably fair dealer, a broadcast booth, custom music, avatars and tradeable totems.

**Status:** Phase 1, "The Honest Dealer", is built. The rules engine, the shuffle and the fairness proof are done, and you can play a text version in the terminal. Phase 2 (the arcade table in the browser) is next. See the [roadmap](docs/PROJECT_PLAN.md#13-roadmap).

## Read

- [Project plan](docs/PROJECT_PLAN.md)
- [How the dealer stays honest](docs/FAIRNESS.md) and the latest [fairness report](reports/fairness-report.md)
- [Booth script and recording spec](docs/SOUNDBITES.md)
- [Style tile](docs/design/STYLE_TILE.md): the neon synthwave look

## Try it

You need **Node.js 22** (free, from [nodejs.org](https://nodejs.org)). Then open a terminal in this folder and run:

```
npm install
npm run play
```

`npm install` downloads the tools the project uses (one time only). `npm run play` deals you into a game against five bots. Type `h` at any prompt for the moves.

| Command | What it does |
|---|---|
| `npm run play` | Play in the terminal. After a hand, type `v` to check that hand's deal was honest. |
| `npm run play -- --bots 2` | A smaller table. The extra `--` passes the option through to the game. |
| `npm run play -- --fast` | No pauses between the bots' moves |
| `npm test` | Runs every rules and fairness test (about 10 seconds) |
| `npm run fairness` | Writes a fresh [fairness report](reports/fairness-report.md) from a million shuffles (about a minute) |
| `npm run typecheck` | Checks the code for mistakes without running it |

## What's where

```
packages/engine/      the rules brain: shuffle, deal, betting, side pots, hand ranking
  src/                  the engine itself, with plain-English notes throughout
  test/                 the tests that prove it works
  cli/play.ts           the terminal game
scripts/              the fairness report, and a separate Python checker for "verify this hand"
reports/              the latest fairness report
docs/                 the plan, the fairness write-up, the booth script, the design
.github/workflows/    automatic checks that run on every change (tests only; nothing is published)
```
