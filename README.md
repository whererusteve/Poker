# Poker
A non biased poker app for homies

No-Limit Hold'em, arcade style in neon synthwave, with a provably fair dealer, a broadcast booth, custom music, avatars and tradeable totems.

**Status:** Phase 2, "Arcade Table", is built. You can play the Arcade Ladder, a Sit & Go or a heads-up duel against bots in the browser, on a phone or a laptop, with placeholder art and placeholder bot writing. You can also **play with friends** at a private table with an invite code (see below). Phase 1, "The Honest Dealer", sits underneath it all: the rules engine, the shuffle and the fairness proof. Phase 3 (the booth: announcer, commentary and music) is next. See the [roadmap](docs/PROJECT_PLAN.md#13-roadmap).

## Read

- [Project plan](docs/PROJECT_PLAN.md)
- [How the dealer stays honest](docs/FAIRNESS.md) and the latest [fairness report](reports/fairness-report.md)
- [Put the game online with a Raspberry Pi](docs/RASPBERRY_PI.md)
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

## Get the app

**Get the app** on the title screen offers the first two of these:

- **Download it.** The whole game in one file, `holdem.html`, for a computer. Double-click it and play the bots with no internet and nothing to install. `npm run build` makes it at `apps/client/dist/holdem.html`, so you can also send it to someone yourself. To join an online table from it, open the invite link in a browser.
- **Install it.** Its own icon and window, on a phone or a computer. Browsers only offer this from a secure (`https`) address or on the computer running the server, so phones have to wait until the game has a home on the internet. iPhones can use **Share → Add to Home Screen** in Safari.
- **Double-click version, with friends.** A folder for Mac or Windows with everything inside, so there's nothing to install and nothing to type. Double-click **Start Poker**: the game opens in the browser, and friends on your Wi-Fi can join your table. `npm run desktop` makes the zip files, in `dist/desktop`. Each has a **Read me first** that explains the warning Macs and Windows show for programs that don't come from a store.

A downloaded copy doesn't update itself: download it again to get a newer version.

## Play with friends

Online tables need the game server: a small program that deals the cards and passes moves between everyone's devices. For a home game, your own computer can be the server.

```
npm install
npm run server
```

It prints two addresses:

- **On this computer:** open this one yourself.
- **On your network:** send this one to friends on the **same Wi-Fi**. It looks like `http://192.168.1.23:8787`.

This stays on your home network: nothing goes on the internet. To leave it running on a Raspberry Pi instead, see [Just your home network](docs/RASPBERRY_PI.md#just-your-home-network).

Then **Play with Friends → Open a table**. You get a six-character table code and an invite link to send. Friends open the link (or type the code), pick a name and join. As the host you choose bots for empty seats, blind speed, the shot clock and starting chips, then **Shuffle up & deal**.

Good to know:

- Keep the terminal open while you play. **Ctrl+C** stops the server and ends every table.
- If someone's connection drops, their seat is held. The dealer checks or folds for them until they're back. Reloading the page offers **Back to table** on the title screen.
- Friends can join a game already under way with the same link or code. They sit down straight away and are dealt in from the next hand, after posting a big blind. A game holds up to 9 seats.
- The shot clock only shows up for the last 5 seconds of a turn.
- Your computer may ask whether to let Node.js accept connections. Say yes for private networks only.
- Seeds are revealed when the match ends, and every device then checks every deal it was in. Online, your device also adds its own random seed to every shuffle. [How that works](docs/FAIRNESS.md#online-tables-the-fingerprint-goes-out-a-hand-early).

For friends **not** on your Wi-Fi, follow [Put the game online](docs/RASPBERRY_PI.md). It starts with a free temporary address you can try tonight from your own computer, then sets up a Raspberry Pi with a permanent one through Cloudflare Tunnel.

To work on the online screens with live reloading, run `npm run dev:server` in one terminal and `npm run dev` in another.

| Command | What it does |
|---|---|
| `npm run dev` | Play in the browser, with changes showing up as you save |
| `npm run server` | Builds everything and starts the game server for a home game (see above) |
| `npm run dev:server` | The game server on its own, restarting when you save, for use alongside `npm run dev` |
| `npm run build` | Builds the finished game into `apps/client/dist`, including the one-file download `holdem.html`, and the server into `apps/server/dist` |
| `npm run desktop` | Makes the double-click versions for Mac and Windows (see [Get the app](#get-the-app)) |
| `npm run play` | The text version in the terminal. After a hand, type `v` to check that hand's deal was honest. |
| `npm run play -- --bots 2` | A smaller table. The extra `--` passes the option through to the game. |
| `npm run play -- --fast` | No pauses between the bots' moves |
| `npm test` | Runs every rules, fairness, bot and content test (about 10 seconds), and checks your content files |
| `npm run e2e` | Builds the game and plays it in a real browser, phone-sized and laptop-sized, including two friends at an online table (about two minutes) |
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
  src/ui/               the screens and the table (Online.tsx: playing with friends)
  src/net/              the live connection to the game server
  src/styles/           the neon look
  e2e/                  browser tests that play the built game
apps/server/          the game server: private tables, invite codes, the online dealer
packages/game/        running a match: the dealer's side, and what each player's screen shows.
                        The same code runs solo in the browser and online on the server.
packages/engine/      the rules brain: shuffle, deal, betting, side pots, hand ranking, bots
  src/                  the engine itself, with plain-English notes throughout
  test/                 the tests that prove it works
  cli/play.ts           the terminal game
scripts/              the fairness report, and a separate Python checker for "verify this hand"
reports/              the latest fairness report
docs/                 the plan, the fairness write-up, the booth script, the design
.github/workflows/    automatic checks that run on every change (tests only; nothing is published)
```
