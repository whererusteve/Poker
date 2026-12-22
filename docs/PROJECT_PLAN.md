# [Working Title]: No-Limit Hold'em, Arcade Edition
## Project Plan, v0.5

**Status:** Phases 1 and 2 are built (see §13): the honest dealer, and the arcade table you can play in a browser. The heart of Phase 5 is built early, at your request: private tables with friends through invite codes, on your home Wi-Fi today, and ready to host on the internet when you choose a host. Phase 2 is waiting on your bot writing. Phase 3, the booth, is next. The core decisions are in the decision log (§15).
**Lines marked "→ Still open"** are decisions that remain. None of them blocks Phase 2.
**Companion doc:** [`SOUNDBITES.md`](./SOUNDBITES.md) is the booth script and recording spec.

---

## 1. The pitch (placeholder copy for you to rewrite)

An arcade-style No-Limit Texas Hold'em game for friends. It has a broadcast booth: a play-by-play announcer and a color commentator calling every hand. Your own music sits under the action, you build your own avatar, and you collect totems that sit on your cards and keep a record of the hands they've seen. Underneath all the neon is a dealer you don't have to trust: every shuffle is cryptographically random, and anyone can check it after the hand.

---

## 2. Design pillars

These five rules decide every trade-off below.

1. **The deal is sacred.** Fairness can't be negotiated. Every other feature is presentation.
2. **Real poker, arcade presentation.** The rules are pure No-Limit Hold'em. "Arcade" describes how it looks, sounds and moves. It never changes the rules.
3. **The broadcast booth.** Commentary should make every hand feel like it's on TV.
4. **Your stuff tells your story.** Avatars and totems carry identity and history, and they have no effect on play.
5. **No dark patterns.** No pay-to-win, no rigged drama, and no buying chips.

---

## 3. Integrity charter (the constraints; you write the public version)

This is the promise the code has to keep. Later it becomes a short "How we deal" page.

- Every shuffle uses a **cryptographically secure** random number generator.
- The **whole deck is shuffled once, before each hand**. No card is ever picked on demand mid-hand.
- **Everyone gets the same dealing process**: new players, winners, losers, anyone who has paid for anything. The shuffle never knows who is sitting where.
- **No engineered drama.** The game never adjusts cards to create bad beats, comebacks or near misses.
- **AI opponents never see your cards**, and the deck is never stacked to change difficulty. Only the quality of a bot's decisions makes it harder.
- **Cosmetics never touch the cards.** *Totems bring style, not luck.*
- **The booth only knows what the table knows.** The announcer can't tip anyone off.
- **Avatars never react on their own to hidden cards.** No built-in tells.
- **Every hand can be verified** after the fact (see §4.3).

---

## 4. The fairness engine (the heart of the project)

### 4.1 Shuffling

- **Algorithm:** a Fisher–Yates shuffle. It's the textbook method: walk through the deck and swap each card with a randomly chosen card from the part not yet shuffled. When the random numbers are fair, every one of the 52! possible deck orders is exactly as likely as any other.
- **Randomness source:** the operating system's cryptographic generator (`crypto.getRandomValues` in browsers, `crypto.randomInt` in Node).
- **No "modulo bias":** turning a random number into a number from 1–52 the lazy way favors some outcomes slightly. We use *rejection sampling*, which throws away the few values that would cause the lean.
- **Enough randomness to reach every deck:** 52! is about 8 × 10⁶⁷, or roughly 2²²⁶ possible orders. Each hand draws from a 256-bit seed space, so every possible order can actually come up.

> **Plain-English sidebar: why not just use `Math.random()`?**
> In 1999 a group of security researchers broke a real online poker site's shuffle. It had two flaws. The shuffle loop was subtly biased, and the random generator was seeded from the system clock. Once they could see their own two cards and the flop, they could work out the *entire deck* in real time. Ordinary random functions are built to be fast, not unpredictable. Cryptographic ones are built so that nobody can guess what comes next, even after watching a lot of output. That difference is the whole ballgame here.

### 4.2 Server-authoritative dealing (for online tables)

"Server-authoritative" means the deck lives **only on the server**. Your phone receives your two hole cards and the community cards, and nothing else. Opponents' cards are never sent to your device until showdown. Even a hacked copy of the app can't peek, because the information was never sent.

In single-player mode the "server" is your own device. That's fine, because the only person you could cheat is yourself. The bots still get only their own cards (§5.4).

**Built.** The online dealer is `apps/server`. Every message from the dealer goes either to the whole table or to one seat, and the only one-seat messages are your own cards and your own buttons. Each device adds its own random seed to every shuffle and checks the whole match at the end ([FAIRNESS.md](./FAIRNESS.md#online-tables-the-fingerprint-goes-out-a-hand-early)).

### 4.3 Provably fair: verify any hand yourself

This is a commit-reveal scheme. It's a bit like sealing the deck order in an envelope before the hand and opening it afterward:

1. **Before the hand:** the server picks a secret random *server seed* and publishes its fingerprint (a SHA-256 hash). The fingerprint locks the seed in without revealing it.
2. **Players add their own randomness:** each player's device sends a random *client seed*. The server has already committed, so it can't pick a seed that works well against these.
3. **The shuffle** is computed from server seed + all client seeds + hand number.
4. **After the hand:** the server reveals its seed. Anyone can check that it matches the fingerprint and recompute the exact deck order.
5. A **"Verify this hand"** button in the hand history does this check in one tap.

**Decided: when seeds are revealed.** Revealing right after each hand would also reveal folded players' cards, and real players treat that as information. So single-player reveals immediately. Online tables reveal when the table session ends, and every hand stays verifiable from then on.

**Honest limits.** This proves the shuffle wasn't chosen or altered. It does *not* prove the server didn't peek at cards during play. We handle that with design: hole cards are never logged in readable form while a hand is live. Full "trustless" card cryptography exists (it's called *mental poker*), but it's heavy. It's parked as a possible later upgrade.

### 4.4 Proving it with statistics

An automated test suite runs on every code change:

| Test | What "pass" looks like |
|---|---|
| Card position uniformity (millions of shuffles) | Every card lands in every one of the 52 positions about 1/52 of the time (chi-square test) |
| Starting hands | Pocket pair ≈ 5.88%, pocket aces ≈ 0.45% (1 in 221), suited ≈ 23.5% |
| Hand evaluator, exhaustive | Across **all 133,784,560** seven-card hands, the evaluator finds exactly 4,324 royal flushes, 37,260 straight flushes, 224,848 quads, and so on down the known table |
| Chip conservation | Total chips at the table never change except through buy-ins |

**Shuffle Lab (a player-facing screen):** run 100,000 shuffles in your browser and watch the histograms flatten out. It's a transparency feature and a toy at once.

### 4.5 Rules engine correctness

These are where poker apps usually get it wrong. Each one gets its own tests:

- Heads-up blinds: the button posts the small blind, acts **first** preflop and **last** after the flop
- Minimum raise equals the size of the last full bet or raise
- A short all-in that isn't a full raise does **not** reopen betting to players who already acted
- Multiple side pots with three or more all-ins of different sizes
- Split pots and the odd chip
- Button movement when players bust
- Showdown order and mucking (Phase 1 shows every hand still in at showdown; mucking comes later)
- Kickers and ties, wheel straights (A-2-3-4-5), counterfeited two pair

---

## 5. Gameplay and modes

### 5.1 The arcade layer (presentation only)

- **Juice:** screen shake on all-ins, chips that bounce and stack, snappy card flips, a big **ALL IN!** splash
- **TV-style all-in runouts:** once the cards are face-up, show win-percentage bars and slow motion on the river
- **Shot clock** that stays out of sight until the last 5 seconds of your turn, then lights a fuse and counts down. A small time bank for big decisions may come later.
- **VS screen** for heads-up and boss matches
- **Instant replay** of the night's biggest hands, with the booth calling it again
- **Streak and title flair** ("ON A HEATER ×3"). This is cosmetic only.

### 5.2 The look: neon synthwave

**Decided.** Here's what it means in practice. The reference board is the [style tile](./design/STYLE_TILE.md).

**The scene**
- A deep indigo-to-black sky, a striped sunset sun on the horizon, and a glowing perspective grid floor running toward it
- The table: dark felt (deep purple or near-black) with a glowing neon rail in place of the wood rail. The pot sits in a soft spotlight.
- Chips in neon colors, each with its own pattern too (see §11)

**Palette (a starting point to tune by eye)**

| Role | Color | Hex |
|---|---|---|
| Background | Midnight indigo | `#0D0221` |
| Primary neon | Hot magenta | `#FF2A6D` |
| Secondary neon | Electric cyan | `#05D9E8` |
| Accent | Sunset orange → yellow | `#FF6C11` → `#FFD319` |
| Support | Ultraviolet | `#7B2FF7` |
| Text | Off-white | `#F5F3FF` |

**The cards stay readable.** The cards are the one place the neon backs off. Faces are bright and clean with crisp suit symbols, and the glow sits only on the card edges. The four-color deck option gets its own neon-friendly suit colors.

**Type**
- Logo and big splashes ("ALL IN!", "SHIP IT"): chrome or outlined italic display lettering with a glow
- Numbers (chip counts, pot, clock): a digital, LCD-style face
- Menus and body text: a plain sans-serif that stays readable on a phone
- Free fonts to try (SIL Open Font License, free to use and ship with the app): **Monoton** or **Audiowide** for display, **Orbitron** for numbers, **Inter** for the interface

**Effects (synthwave "juice")**
- Bloom and glow on neon lines, faint scanlines, an optional curved CRT screen
- All-in: the grid floor speeds up and the sun pulses in time with the heartbeat SFX
- Big win: the winner's ring name flickers on like a neon sign
- Bad beat: a quick VHS "tracking glitch"
- The table is built from ordinary web page parts styled with CSS, so the glow, grid and flicker are styling rather than custom graphics code (see §12.3 for why this changed from Phaser)

**Two guardrails**
- **Low-effects mode:** glow and bloom are hard work for older phones. One switch turns them down, and the game suggests it if the frame rate drops.
- **Photosensitivity:** nothing flashes more than three times a second, and *Reduce motion* also turns off flicker, glitch and screen shake.

**What the look suggests for sound:** arpeggiated synth stings, gated-reverb snare hits on all-ins, analog-style bleeps for the interface. It could also push the booth toward the feel of an '80s late-night sports broadcast. Whether the voices lean into that is your call.

### 5.3 Modes

| Mode | What it is | Phase |
|---|---|---|
| **Arcade Ladder** | Single-player. Climb a ladder of AI "bosses," each with a personality and taunts. Bust and you get **"CONTINUE?"** with a fresh stack (credits used are tracked, arcade-style). Beat the final boss and you earn a title and a totem. | 2 |
| **Quick Sit & Go** | 2–9 players vs bots, with normal, Turbo and Hyper blind speeds | 2 |
| **Heads-Up Duel** | One on one, with a VS intro | 2 |
| **Private Table** | Online with friends through an invite code. This is the "homies" mode. | 5 |

**Decided: table size.** 6 players by default (faster, more action), with 2–9 supported.

### 5.4 AI opponents

- Personalities live in a content file that you write: name, bio, ring name, taunts, and a playstyle profile.
- Starting archetypes: **The Rock** (tight and passive), **The Maniac** (loose and aggressive), **The Calling Station**, **The Shark** (tight and aggressive), **The Wildcard**.
- Each bot only gets what a real player in its seat would know. Difficulty comes from better decisions, not better cards.

---

## 6. The broadcast booth: announcer and color commentary

### 6.1 Two roles

- **Play-by-play (PBP):** *what just happened.* Short and punchy, on the beat. ("The flop!" "ALL IN!")
- **Color:** *why it matters, plus personality.* Reactions, jokes, poker wisdom. ("That's not a hand, that's a personality.")

**Decided:** two distinct voices, you and a second voice. **→ Still open:** who plays which role. The booth is clean by default, and an opt-in "spicy" pack can come later.

### 6.2 The information firewall

The game engine produces two kinds of "views" of the table:
- **Public view:** what everyone can see (board, bets, timing, cards shown at showdown)
- **Seat view:** public view plus that seat's own hole cards

The **booth, bots, avatars and spectators only receive views**, never the raw deck. Lines like "bad beat," "slow-play revealed" or "hero call" can only fire *after* the cards are face-up. Tells are built out of the system's structure rather than avoided by being careful.

### 6.3 The director (how lines get picked)

- Every game moment fires an **event** (`FLOP`, `ALL_IN`, `C_BAD_BEAT`…). Each event has a pool of recorded lines.
- **No-repeat bag:** a line doesn't repeat until most of its siblings have played.
- **Cooldowns** stop the booth from talking over itself or narrating every check.
- **Priority:** play-by-play outranks color, and big moments (all-ins) interrupt small ones.
- **Banter pairs:** after a PBP line, a chance the color voice answers it. These are scripted call-and-response pairs.
- **Chattiness slider:** *Booth off → Quiet → Normal → Can't Shut Up.*
- **Subtitles** for every line, on by default.
- **Before recordings exist:** subtitles plus optional temporary text-to-speech, so timing can be tested while you record.

### 6.4 Ring names

The announcer can't say every player's real name, so players choose a **ring name** from the recorded list (fighting-game style: *"In seat three… THE ICEBERG!"*). It's one of the main ways the booth will feel personal.

> **Plain-English sidebar: why your words live in a data file, not in the code.**
> All the lines, bot bios, ring names and totem lore go in plain text files under `content/`. You can open them, edit a line, save, and the game picks it up. You never touch the logic. The code only knows "when `ALL_IN` happens, pick a line from the `ALL_IN` list." You own the words, the code owns the plumbing, and you'll learn to read a simple data format (YAML) along the way.

---

## 7. Audio and custom music

### 7.1 Mixer architecture

```
Master
 ├── Music   ← ducks under VO
 ├── SFX     ← chips, cards, UI (ducks lightly under VO)
 ├── PBP     ← announcer
 ├── Color   ← color commentator
 └── UI
```

- Each bus has its own volume and mute in Settings.
- **Ducking (starting values, yours to tune):** music −8 to −10 dB under VO, about 50 ms attack, about 400 ms release.
- **One VO line at a time**, except for scripted banter overlaps.
- **Tension moments:** during an all-in runout the music gets a low-pass filter sweep and a heartbeat SFX bed, then opens back up on the reveal.

### 7.2 Custom music

- Load your own files (MP3, WAV, OGG, FLAC, M4A) from your device and build a playlist with shuffle and crossfade.
- Each track is **loudness-matched on load** so one hot master doesn't blow out the booth.
- **Your music plays only on your device.** Streaming it to other players at the table would be a public-performance licensing problem. Everyone at the table hears their own soundtrack.
- **Default soundtrack:** openly licensed synthwave tracks for now (see §7.3), for anyone who doesn't load their own.

### 7.3 Default soundtrack: openly licensed now, swappable later

**Decided:** start with openly licensed music, and make it easy to replace or add to at any time.

> **Plain-English sidebar: "open source" music and its licenses.**
> Most free music online comes under a Creative Commons license. The license is a short code, and each part of the code is a condition:
> - **CC0:** public domain. No conditions at all.
> - **BY:** you must credit the artist.
> - **NC (NonCommercial):** no commercial use. Fine for a game among friends, but it would block us if this ever became a product.
> - **ND (NoDerivatives):** no edits. Trimming, looping or loudness-matching can count as edits.
> - **SA (ShareAlike):** anything made with it has to carry the same license. Workable, but it gets murky inside a game.
>
> **Our rule: CC0 and CC BY only.** That keeps the product door open and the paperwork simple. Also, "royalty-free" doesn't mean free. It usually means "pay once" under the seller's own terms, so we skip those for now.

**Built so you can swap it later**
- Every track goes in one list (`content/music/soundtrack.yaml`) with its title, artist, license, source link and credit line.
- The **Credits screen builds itself** from that list, so no attribution gets missed.
- Adding or replacing a track means dropping in the file and adding one entry. Swapping in original music later (yours or a composer's) works the same way.
- Players' own music (§7.2) still plays over all of this.

**Slots to fill (about 6–8 tracks)**

| Slot | Feel | Plays during |
|---|---|---|
| Main menu | Signature theme, mid-tempo | Title screen and menus |
| Table (low) | Laid-back, steady groove | Normal play |
| Table (high) | Driving, more energy | Late tournament, short stacks, heads-up |
| Tension bed | Pulsing, sparse | All-in runouts, under the heartbeat |
| Boss / VS | Big and dramatic | Arcade Ladder boss intros |
| Victory sting | Short (5–10 s) | Winning a tournament |
| Game over | Short and wry | Busting out, the CONTINUE screen |

**A note on intensity:** free tracks rarely come as stems (drums, bass and synths as separate files). For now the game builds intensity with filters, EQ and switching between the low and high table tracks. If original music comes later, it could arrive as stems for true layered intensity.

**Where to look:** OpenGameArt.org (made for games, filterable by license), Free Music Archive and ccMixter (filter to CC0 or CC BY), and Incompetech (CC BY). Always confirm the license on the track's own page. If this repo is ever made public, the repo itself is redistributing the files, which is one more reason to stick to the two safe licenses. **You pick the tracks, since it's your ears. I build the slots and the credits.**

### 7.4 SFX list (first pass)

Card deal, card flip, card slide (muck), chip toss (small, medium, large), chip stack rattle, all-in shove, pot push, shot-clock tick, time-bank warning, button press, emote pops, totem placement "clink," win sting, bust sting, level-up sting, VS-screen hit.

**Sound palette:** synth-based to match the look. Placeholder SFX can come from CC0 sound packs or be generated with free retro-SFX tools like jsfxr, whose output is ours to use.

---

## 8. Avatars

- **Layered "paper doll" system:** body, skin tone (inclusive range), face shape, eyes, brows, mouth, hair and color, facial hair, eyewear (poker sunglasses, obviously), headwear (toque, visor, cowboy hat, helmet), outfit, accessories.
- **Emotes** on a cooldown: wave, thumbs-up, facepalm, celebrate, "thinking," and so on. Players trigger them. They never fire automatically from your cards.
- **Saved as a small recipe** (a list of part IDs and colors), so avatars are tiny to store and send.
- **Placeholder art:** free CC0 asset packs while we prototype, then commissioned or original art.

**Decided: neon synthwave** (§5.2). Avatars are clean vector art with neon rim lighting, as if lit by the table. The wardrobe almost writes itself: aviators and poker sunglasses, windbreakers, headbands, leather jackets, big hair. Some modern and local options (toques, ski shells) sit alongside, so it isn't only an '80s costume party.

---

## 9. Totems

### 9.1 What a totem is

In live poker, players set a small object on their hole cards: a lucky coin, a figurine, a rock. It's called a **card protector**. Totems are that object. Yours sits on your cards at the table, shows on your profile, and does a little flourish when you win a pot.

### 9.2 Totems have history

Every totem is a **numbered individual** with its own record:
- When and how it was made ("Earned: first Arcade Ladder clear")
- Every owner it has had
- Notable moments it sat through ("On the cards for a Royal Flush, 2027-03-04")

**Moment Totems** are made *from* a historic hand. Hit a royal flush and you get a one-of-one totem engraved with those five cards and the date. You can't buy one. You have to be there.

### 9.3 How you get them

- **Achievements:** first win, first ladder clear, win with 7-2 ("The Hammer"), survive five all-ins in one session, 1,000 hands played, and so on
- **Moments:** generated from rare hands (see above)
- **Seasonal or event drops:** for example, everyone at a particular home game night gets one
- **Gifting and trading**
- **Not** from paid random boxes, ever

### 9.4 Trading

- **Totem-for-totem swaps only.** No chips or money changes hands.
- **Two-step confirmation with a locked preview,** so nobody can swap something at the last second.
- The trade goes into both totems' history.
- Anti-farming rule: achievements earned at private tables need a minimum number of players to count, so two friends can't feed each other totems.

**Why no chips or money for totems?** Once a randomly obtained item can be traded for something with value, you're in loot-box and gambling-regulation territory (Belgium, for one, treats paid loot boxes as gambling). It also cuts against pillar #5. Swap-only trading keeps totems about stories, not prices.

**→ Still open (needed by Phase 4): totem world.** Generic (dice, coins, skulls, crowns), or something with a sense of place? Coastal and alpine BC, for instance: a herring, an avalanche probe, a cedar burl, a beacon. Whatever you choose gets the synthwave treatment of chrome, holographic foil and neon edges. This is your territory.

---

## 10. Chips, money and legal guardrails

- **Decided: play chips only. No cash-out. No chip purchases.**
- Why this matters:
  - In BC, legal real-money online gambling runs through BCLC's PlayNow. A private app can't offer it.
  - Even "chips you buy but can't cash out" has been treated as gambling. A 2018 US federal appeals court ruling (Washington State) found purchasable virtual casino chips to be a "thing of value."
  - Selling chips also creates exactly the incentive to rig drama that pillar #1 forbids.
- **Age rating:** app stores rate simulated-gambling games for adults whatever the currency. Plan the audience accordingly.
- **Reality checks:** an optional session timer ("You've been playing 2 hours") and hand-count stats. It's cheap to build and fits the ethos.
- *This is planning, not legal advice. Get a proper review before any public launch or monetization.*

**Decided: friends first.** The door to a future product stays open (standard accounts and hosting, CC0 or CC BY music only), but we don't build for it yet.

---

## 11. Accessibility

- **Four-color deck option** (blue diamonds, green clubs), a real online-poker standard
- Subtitles for all booth audio, on by default
- **Reduce motion** setting (turns off screen shake, flicker and glitch effects)
- **Photosensitivity-safe by default:** nothing flashes more than three times a second
- **Low-effects mode** (turns down glow and bloom on older phones)
- Colorblind-safe chip colors (color plus pattern)
- Adjustable text size, keyboard shortcuts on desktop, thumb-reachable controls on phones
- A text action log that screen readers can read

---

## 12. Technical architecture (plain language)

### 12.1 Recommendation: a web app first, installable on phones

One codebase runs on phones, tablets and laptops. It's shared with friends as a link, and it can be "installed" to the home screen like an app (this is called a PWA). There's no app-store approval cycle while we iterate. Native iOS and Android wrappers can come later if they're needed.

**Decided:** web app / PWA first.

### 12.2 Repo layout

```
poker/
├── packages/
│   ├── engine/        ← the rules brain: shuffle, deal, betting, side pots, hand ranking.
│   │                     No graphics, no sound. Pure logic, heavily tested.
│   └── game/          ← running a match: the dealer's side and each player's screen.
│                         Shared by the browser (solo) and the server (online).
├── apps/
│   ├── client/        ← what you see and hear: table, avatars, booth, music player
│   └── server/        ← the dealer for online tables: rooms, invite codes, live connections
├── content/           ← YOUR files: booth script, bot personalities, ring names, totem lore
├── assets/
│   └── audio/vo/      ← your recordings
└── docs/              ← this plan, the soundbite script, the integrity charter
```

**Why keep the engine separate?** The same rules brain runs in single-player on your phone *and* on the server for online play. That means one set of rules and one set of tests. Because it has no graphics, it can be tested at machine speed: millions of hands in minutes.

### 12.3 Tools

| Job | Tool | Why |
|---|---|---|
| Language | **TypeScript** | JavaScript with labels on everything, so mistakes show up before the game runs |
| Table and animation | **React + CSS** (changed from Phaser in Phase 2) | Text stays crisp at any size, screen readers can read the table, and the browser tests can press real buttons. Phaser stays an option if a later effect needs it. |
| Menus, avatar editor, trading | **React** | The standard for app-style screens |
| Audio | **Web Audio API** | Built into browsers. Real buses, gain automation, filters for ducking. |
| Online play | **Node.js + WebSockets** (the small `ws` library; Colyseus wasn't needed) | Real-time multiplayer rooms. The rooms are simple enough that a framework would add more than it saves. |
| Data | **SQLite → Postgres** | Accounts, totems, trade history, hand histories |
| Tests | **Vitest** | Fast test runner for the fairness and rules suites |
| Browser tests | **Playwright** | Plays the built game in a real browser at phone and laptop sizes |
| Build | **Vite** | Turns the code into a fast, small website; reloads instantly while you edit |
| Fonts | **Open-license fonts** (SIL OFL), shipped with the app | Free to use and ship, with no calls out to font services |

---

## 13. Roadmap

Each phase ends with something you can actually play or hear. Sizes are relative effort (S/M/L/XL), not calendar promises.

| Phase | Name | Size | Demo at the end | Your parallel track |
|---|---|---|---|---|
| **0** | Plan | S | This document, agreed | Decisions made; first pass on the booth script |
| **1** ✅ | **The Honest Dealer** | M | A text-only game in the terminal, plus a fairness report: shuffle stats, the exact 133M-hand evaluator check, rules edge-case tests | Rewrite and record the high-frequency booth lines |
| **2** ✅ | **Arcade Table** | L | Play a 6-max Sit & Go and the Arcade Ladder vs bots in the browser, on your phone. Placeholder art. | Write bot personalities, bios and taunts; react to the neon look in a playable build |
| **3** | **The Booth** | M | Mixer, custom music loader, ducking, commentary director, subtitles. Your recordings drop straight in. | Record the rest; curate the default soundtrack; tune the mix |
| **4** | **Avatars and Ring Names** | M | Avatar editor, emotes, ring-name intros, totems displayed on the cards | Ring-name list, avatar wardrobe wish list, totem world decision |
| **5** ◐ | **Homies Online** | XL | Private tables with friends through invite codes. Accounts. "Verify this hand." | Run a real home-game playtest |
| **6** | **Totem Economy** | L | Minting, history records, Moment Totems, trading | Totem lore and naming |
| **7** | **Polish and Launch Prep** | M | Accessibility pass, instant replay, Shuffle Lab, legal review checklist, PWA install | Integrity charter copy, "How we deal" page |

**Phase 1 is built.** `npm run play` plays a terminal game against bots, with "verify this hand" after every hand. `npm run fairness` writes the [fairness report](../reports/fairness-report.md). The engine has 72 tests, including a fuzz test of 4,000 random hands and the exact count of all 133,784,560 seven-card hands. A separate Python checker reproduces any deal from its seeds. The technical write-up is [FAIRNESS.md](./FAIRNESS.md).

**Phase 2 is built.** `npm run dev` opens the game in a browser. It has the three single-player modes from §5.3:
- the **Arcade Ladder**: six bosses heads-up, CONTINUE? with a 10-second countdown and a credits count, and a title at the top
- **Quick Sit & Go** for 2–9 players at Normal, Turbo or Hyper speed
- the **Heads-Up Duel** with a VS intro

The table works on a phone and a laptop. It has the ALL IN splash, screen shake, the neon-sign win, the live win-chance bars when everyone is all in, and a deal checker (✔) that verifies every hand. The settings are a four-colour deck, reduce motion, low effects, scanlines, text size, game speed and an optional shot clock. The game can be installed to a home screen (from a secure address) and opens offline, or downloaded as one file that plays the bots on any computer. The bots are now steered by your content file (§5.4) and think in real win chances after the flop. 106 tests plus 10 browser tests run on every change. Art is placeholder, and every name, bio and taunt in `content/bots.yaml` is waiting for your words.

**Phase 5's core is built early.** "Play with Friends" on the title screen opens a private table with a six-character code (no vowels, so a code can't spell a word). Friends join by typing the code or opening the invite link. The host picks bots for empty seats, blind speed, shot clock and starting chips, then deals. Seats are drawn at random. If someone's connection drops, their seat is held and the dealer checks or folds for them quickly until they're back; reloading the page offers "Back to table" on the title screen. When the match ends, every device checks every deal it was in and shows the final standings, and the table goes back to its lobby for another game. `npm run server` runs it on your computer for a home game on your Wi-Fi. A Dockerfile is ready for hosting it on the internet. Friends can also join a game already under way: they sit straight down, post one big blind and are dealt in from the next hand (§15 #18). Still to come in Phase 5: accounts and hosting.

**Why single-player first:** fairness, arcade feel, the booth and avatars can all be built and proven without servers, accounts or databases. Multiplayer and trading are the biggest jump in complexity, so they come after the fun is proven.

---

## 14. Who does what

| You (content and creative) | Me (structure and code) |
|---|---|
| Booth script: final lines, voices, recording | Engine, fairness system, tests |
| Ring names, bot personalities, taunts | Commentary director and event system |
| Totem concepts, names, lore | Data formats you can edit without coding |
| Art direction feedback; curating the default soundtrack | Mixer, ducking, music loader, soundtrack list and credits screen |
| The mix (you're the sound mixer) | Starting mix values for you to tune |
| Integrity charter and "How we deal" copy | Making the code keep those promises |

**Learning on-ramps:** you'll edit YAML content files from Phase 2. In Phase 3 I'll walk you through how an event travels from the engine to the booth, which is a good first look at how the pieces talk to each other.

---

## 15. Decision log

| # | Decision | Status |
|---|---|---|
| 1 | Audience | **Decided:** friends first; door to a product left open |
| 2 | Platform | **Decided:** web app / PWA first |
| 3 | Art direction | **Decided:** neon synthwave (§5.2) |
| 4 | Money | **Decided:** play chips only, no purchases |
| 5 | Voices | **Decided:** two distinct voices. **Open:** who plays which role |
| 6 | Booth tone | **Decided:** clean by default; opt-in spicy pack later |
| 7 | Seed reveal timing | **Decided:** immediate in single-player, end of session online |
| 8 | Default soundtrack | **Decided:** openly licensed (CC0 or CC BY) for now, swappable (§7.3) |
| 9 | Table size | **Decided:** 6-max default, 2–9 supported |
| 10 | Totem world | **Open:** needed by Phase 4 |
| 11 | Button when a player busts | **Proposed (Phase 1):** moving button: it goes to the next seat with chips. Simple and common in home games. The alternative is the casino "dead button" rule. |
| 12 | Showdown | **Proposed (Phase 1):** every hand still in is shown. Mucking a losing hand can come later. |
| 13 | Table drawing | **Proposed (Phase 2):** React and CSS instead of Phaser (§12.3) |
| 14 | Blind speeds | **Proposed (Phase 2):** blinds go up every 10 hands at Normal, 6 at Turbo and 3 at Hyper, from 10/20 |
| 15 | Ladder CONTINUE? | **Proposed (Phase 2):** bust and you get 10 seconds to continue. Continuing replays the same boss with a fresh stack and adds one to your credits count. Giving up starts the ladder over. The title is earned now; the totem arrives with totems in Phase 4. |
| 16 | Shot clock | **Decided:** the clock only appears for the last 5 seconds of a turn: a fuse and a countdown. Before that it runs out of sight, so nobody feels rushed on an ordinary decision. **Proposed (Phase 2):** off by default, with 15 s or 30 s in settings. When it runs out, the game checks for you if that's free, and folds if it isn't. |
| 17 | Online shot clock | **Proposed (online):** always on at online tables, so nobody can stall a game: 15, 30 (default) or 60 seconds, chosen by the host. A player whose connection has dropped gets 1.5 seconds. Like #16, it only shows for the last 5 seconds. |
| 18 | Joining late | **Decided:** friends can join a game already under way. They sit down straight away with the starting stack and are dealt in from the next hand, after posting one big blind. In the big-blind seat, that big blind is their post. In the small-blind seat they post a full big blind instead of the small one. Anywhere else it's an extra big blind that counts as their bet, so they can still check or raise when the action comes round. A game holds 9 seats, counting players who have busted. **Proposed:** a newcomer gets the starting stack, not the table's average. Players who aren't connected when the host deals lose their place in the lobby; when they come back, they join like any late arrival. |
| 19 | Seats and host | **Decided:** seats drawn at random each game; a late arrival takes the next empty seat. **Proposed (online):** the first player in is the host; if they leave the lobby, the next player becomes host. |
| 20 | Hosting | **Leaning:** a Raspberry Pi at home. The server needs only Node (no native add-ons), and the Dockerfile's base image comes in an ARM version, so a 64-bit Pi 4 or 5 should run it unchanged (not yet tried on a real Pi). **Open:** how friends outside your Wi-Fi reach it. Options: open a port on your router (simplest, but it exposes your home network), a private network app like Tailscale (only invited friends can reach it), or a tunnel service like Cloudflare Tunnel (a public address without opening a port). Each needs an account or a router change, so it's your call. |
| 21 | Rebuys | **Open:** a friend who busts can tap Leave, then join again under a new name with fresh chips. That's a rebuy by another route. Allow it as a home-game rebuy, add a proper REBUY button with a limit, or block it? |
| 22 | Downloadable app | **Built:** a one-file download for computers, and installing from the browser. **Open:** app store versions. They need paid developer accounts and store review, and stores have their own rules for card games, so it's your call. |

---

## 16. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Scope creep (multiplayer and trading are big) | Single-player first; each phase ends in a playable demo |
| Rules bugs (side pots, all-in edge cases) | Engine isolated and tested exhaustively before any UI |
| Booth repetition fatigue | Variant counts weighted by how often each event happens (see SOUNDBITES.md); no-repeat bags; chattiness slider |
| Stitched-together speech sounding robotic | Record whole phrases; the announcer says hand *categories* ("Full house!") and subtitles carry the detail ("Kings full of Sevens") |
| Legal exposure | No money anywhere; totems swap-only; review before any public launch |
| Collusion at online tables | Private invite-only tables first; minimum player counts for achievements |
| "Is it rigged?" suspicion (every poker app hears it) | Provably-fair verification, Shuffle Lab, published fairness test results |
| Neon effects too heavy for older phones | Low-effects mode, suggested automatically when the frame rate drops |
| License mistakes with free music | CC0 and CC BY only; every track logged with its source and license; credits generated automatically |
