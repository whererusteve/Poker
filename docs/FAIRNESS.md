# How the dealer stays honest

*Technical reference for Phase 1, "The Honest Dealer", and the online tables. The public-facing "How we deal" page is a separate piece of writing (plan §3 and Phase 7); this document is the spec it can point to.*

Latest statistical results: [reports/fairness-report.md](../reports/fairness-report.md).

---

## The short version

1. **The shuffle is a real shuffle.** All 52 cards are shuffled before the hand with the Fisher–Yates method, driven by the operating system's cryptographic random generator. Every one of the 52! possible deck orders is equally likely.
2. **Nobody can change the deck once the hand starts.** In "provably fair" mode the dealer publishes a fingerprint of its secret seed *before* the hand. Afterwards it reveals the seed, and anyone can re-shuffle the deck from it and check every card. At an online table every player's device also adds a random seed of its own, and checks at the end that it was used.
3. **We test it like we don't trust it.** A million-shuffle statistics report, exact counts of all 133,784,560 seven-card hands, a fuzz test that plays thousands of random hands checking every chip, and two deliberately broken shuffles to prove the tests can catch a cheat.
4. **Nothing at the table can peek.** Bots, the broadcast booth and the screen only ever receive what that seat is allowed to see. Hidden cards are not in the data they get.

---

## 1. Shuffling

| Piece | What we do | Code |
|---|---|---|
| Random numbers | `crypto.getRandomValues`, the operating system's cryptographic generator (the same kind used to make encryption keys) | `packages/engine/src/random.ts` |
| Turning random bits into a number from 0 to n−1 | **Rejection sampling.** Plain `random % n` slightly favours small numbers whenever 2³² isn't a multiple of n. We throw away the few values at the top of the range that cause that lean. | `randomInt()` |
| Shuffling | **Fisher–Yates**, walking from the last card to the first and swapping each with a uniformly chosen card at or before it | `packages/engine/src/shuffle.ts` |
| When | The whole deck is shuffled once, before any card is dealt. Cards then come off the top in the order a real dealer uses: one card to each player starting left of the button, twice round, then burn and flop, burn and turn, burn and river. | `Hand` in `hand.ts` |

**Is 256 bits of seed enough?** There are 52! ≈ 2²²⁶ possible decks. A 256-bit seed has more possible values than that, so the seeded shuffle can in principle reach every order.

**No re-shuffling or re-dealing.** The engine has no way to swap the deck mid-hand, peek at the next card, or deal a different card to a different seat. `dealtCards()` refuses to run until the hand is over.

## 2. Provably fair dealing (commit, then reveal)

This is what "verify this hand" checks.

### The idea

1. **Before the hand**, the dealer picks a secret 256-bit **server seed** and publishes its SHA-256 fingerprint, the **commitment**. The fingerprint pins the seed down without revealing it.
2. Players add **client seeds**. Because they come *after* the commitment, the dealer cannot shop around for a seed that gives a deck it likes. (In Phase 1 single-player, your own device picks the client seed, or you set it with `--client-seed`. At online tables, players' devices will send theirs after seeing the commitment.)
3. The deck is shuffled from the server seed, the client seeds and the hand id together.
4. **After the hand**, the dealer reveals the server seed. Anyone can fingerprint it to check it matches the commitment, re-shuffle, and compare with the cards that were dealt.

**When the seed is revealed:** in single-player, straight after each hand. At online tables, at the end of the session. The seed reveals the whole deck, including the cards of players who folded, and players may not want those shown while the game is still going.

### The recipe (scheme `poker-shuffle-v1`)

Everything needed to rebuild a deck in any programming language:

```
key      = the server seed, as 32 raw bytes (it is written as 64 lowercase hex characters)
message  = UTF-8 bytes of:  "poker-shuffle-v1|" + handId + "|" + clientSeeds joined with ","
           (client seeds are lowercase hex strings, written as text)

random stream, 32 bits at a time:
  block i  = HMAC-SHA256(key, message || i as a 4-byte big-endian counter), i = 0, 1, 2, ...
  each 32-byte block gives eight unsigned 32-bit numbers, read big-endian, in order

randomBelow(n):
  limit = 2^32 − (2^32 mod n)
  repeat: x = next 32-bit number; if x < limit, return x mod n

deck = [0, 1, ..., 51]               card = rank × 4 + suit
                                     rank 0..12 = 2,3,4,5,6,7,8,9,T,J,Q,K,A
                                     suit 0..3  = c, d, h, s
for i from 51 down to 1:
  j = randomBelow(i + 1)
  swap deck[i] and deck[j]

commitment = lowercase hex of SHA-256(the 32 seed bytes)
```

Cards are dealt from `deck[0]` onwards in the order described in section 1.

### Test vector

```
server seed  000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f
commitment   630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd
client seeds ["abcd"]
hand id      golden-1
first cards  4h 5c 2h Tc Ad 4s 8h Jh Kc
```

### A second, independent verifier

[`scripts/verify_deal.py`](../scripts/verify_deal.py) is a short, plain Python script that needs nothing installed beyond Python itself. It was written only from the recipe above. It shares no code with the game. CI checks that it reproduces the test vector, and the terminal game's `v` command prints a ready-to-paste line for it:

```
python3 scripts/verify_deal.py --server-seed … --client-seed … --hand-id … --commitment … --cards "…"
PASS: seed matches the commitment
PASS: the 16 dealt cards match the deck
```

### Online tables: the fingerprint goes out a hand early

At an online table the dealer is the game server, and the players are on their own devices. The order of events is:

1. As each hand is dealt, the server picks the secret seed for the **next** hand and sends everyone its fingerprint (a `commit` message).
2. Each device answers with a fresh 128-bit random seed of its own, tagged with that fingerprint. The server keeps the first seed from each seat for that fingerprint, ignores any other, and sends back a receipt (`seed-ok`).
3. When the next hand is dealt, the deck is shuffled from the secret seed plus every seed that came back, in seat order, using the recipe above. The `hand` message carries the fingerprint, so each screen knows which of its seeds belongs to which hand.
4. The seeds are revealed **when the match ends**, not after each hand (decision #7). A revealed deck shows the cards everyone folded, and seeing those mid-game would show how people play.
5. Each device then checks every hand it was dealt into, by itself: the seed matches the fingerprint it was shown before the hand; its own two cards and the board sit at the right places in the re-created deck; and its own seed is in the list. A seed the server sent a receipt for **has** to be there, or the hand fails. A seed sent without a receipt coming back (usually a connection dropping at that moment) is shown as a note on that hand, so a dealer can't quietly leave a player out.

Why the fingerprint goes out early: the server is locked into its secret seed before any player's seed arrives, so it can't pick a seed that suits theirs. The players never see the secret seed until the end, so they can't steer the deck either. As long as one device's seed is truly random, the server couldn't have chosen the deck, and no player could have predicted it.

The first hand of a match waits up to three seconds for every connected device's seed. A player whose connection has dropped just doesn't add one; the hand is still dealt and still checkable.

The code is `CommitAheadDealer` in [`apps/server/src/room.ts`](../apps/server/src/room.ts), and the device-side checks are in [`packages/game/src/viewer.ts`](../packages/game/src/viewer.ts). The server tests play whole online matches over real connections and check every deal on every player's screen.

### What this does and doesn't prove

It proves the deck wasn't changed after the commitment and that the cards dealt are the cards that seed produces. It does **not** prove that nobody saw the deck during the hand. The server has to know the cards to deal them. Online, the deck and seeds live only in the server's memory until the reveal, and each player is only ever sent their own cards (see §5). Trusting the server not to leak them is the same trust you give a dealer at a real table; private tables among friends keep that circle small. In single-player everything runs on your own device anyway.

## 3. Statistics

`npm run fairness` writes [reports/fairness-report.md](../reports/fairness-report.md). Every section explains itself in plain language. In summary:

| Check | Sample | Pass means |
|---|---|---|
| Card position grid (chi-square, 52 × 52) | 1,000,000 live shuffles | No card favours any position. Also tests the single most unusual card, adjusted for looking at all 52. |
| Starting hands | same | Pocket pairs 3/51, suited 12/51, pocket aces 1/221, each within 4 standard errors |
| Seat luck | same, dealt round a 6-seat table | Every seat gets pairs and aces at the same rate |
| Seeded shuffle | 250,000 decks from fresh seeds | The "verify" path is as uniform as the live one |
| Negative controls | 100,000 each | Two classic broken shuffles **must fail**, and do, with p-values below 10⁻¹² |
| Hand evaluator | all 2,598,960 five-card and all 133,784,560 seven-card hands | Category counts match the known totals exactly |
| Commit-reveal | – | Honest deal verifies; a swapped seed or two swapped cards are caught |

The unit tests (`npm test`) repeat the statistical checks at a smaller scale with a fixed random stream, so they give the same answer on every run and can't fail by luck.

## 4. Rules correctness

The fastest way to lose players' trust is to award a pot wrongly. The engine is checked three ways:

- **Edge-case tests** (`hand.test.ts`): heads-up blind order, minimum raises, short all-ins that do and don't reopen betting, three-way all-ins with side pots, odd chips, uncalled bets, illegal moves.
- **A fuzz test** (`property.test.ts`): 4,000 random hands with 2–9 players, random stack sizes (some shorter than the big blind) and random legal moves. After every action it checks that no chips appeared or disappeared, no stack went negative, and no hidden card was visible. At each showdown, the winner is re-checked with a slow, separate evaluator. The test also fails if the random play stops reaching the hard spots. With its current seed it produces over 7,000 side pots, over 1,000 short all-in raises and about 500 split pots.
- **A full bots-only tournament** in CI, verifying every single deal.

## 5. The information firewall

The engine hands out two kinds of view:

- `publicView()`: what everyone can see. Hole cards are absent (`null`) until they're shown at showdown or in an all-in.
- `seatView(seat)`: the public view plus that seat's own two cards.

Bots receive a `seatView` and nothing else, and the booth (Phase 3) will receive only public events. The event log never contains hidden cards. The fuzz test checks this on every action of every hand.

Online, the same rule decides what goes over the network. The dealer's messages go either to the whole table or to one seat, and the only one-seat messages are your own two cards and your own buttons. A player who reconnects is caught up with the table's messages and their own, never anyone else's. The server tests check that each player received exactly one pair of cards per hand, and that it matched their seat's place in the revealed deck.

## 6. House rules and simplifications

Decisions a player might reasonably ask about:

| Situation | What the engine does |
|---|---|
| Heads-up | The button posts the small blind, acts first before the flop and last after it |
| Minimum raise | At least the size of the last full bet or raise, and never less than the big blind |
| Short all-in raise | Doesn't reopen betting to players who already acted, unless several short all-ins add up to a full raise |
| Big blind can't cover the blind | Other players still need to call the full big blind |
| Uncalled bet | Returned to the bettor before the pot is awarded |
| Odd chip in a split pot | Goes to the first winner clockwise from the button |
| Showdown | Every player still in the hand shows their cards. There's no mucking yet; it can be added later. |
| Button when a player busts | Moves to the next seat that still has chips ("moving button"). It's simple and common in home games, though it isn't the strict "dead button" rule casinos use. |
| All-in with no more betting possible | Cards are turned face up, then the board is dealt out |

## 7. Run it yourself

```
npm install
npm test                       # all the rules and fairness tests
npm run fairness               # the full report (about a minute)
npm run play                   # play, then type v after a hand to verify it
python3 scripts/verify_deal.py --self-test
```
