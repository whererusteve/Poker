# Fairness report

Generated 2026-12-13T16:48:08.373Z · full run · engine commit `e9104a0`
· Node v22.23.5 on linux/x64 · deal scheme `poker-shuffle-v1`

This report is produced by `npm run fairness`. Anyone can run it and get their own copy.
Every check says what it is looking for in plain language, then shows the numbers.

**How to read a p-value.** It answers: *if the shuffle really is fair, how surprising are these results?*
Fair results land anywhere between 0 and 1, and a check fails only below 0.001 (1 in 1,000).
A real flaw drives the number to almost exactly zero, every single run. Because this report uses live
randomness, a fair shuffle will still trip one of these checks about once in 200 runs. If that happens, run it
again: a fluke goes away, a real bias does not.

## Summary

**All 21 checks passed.**

## 1. Every card is equally likely to land in every position

We shuffled **1,000,000** decks with the same random source the game uses and counted where each of the
52 cards ended up: a 52 × 52 grid of counts. In a fair shuffle each card lands in each spot about
19,231 times, give or take ordinary luck. A rigged or sloppy shuffle shows up as cards that
favour the top or bottom of the deck.

| Check | Result | p-value | |
|---|---|---|---|
| Whole grid (chi-square 2701 on 2,601 degrees of freedom) | looks fair | 0.0848 | ✅ Pass |
| Most unusual single card (9s), adjusted for checking all 52 | within normal luck | 0.4663 | ✅ Pass |

Took 3.4 s.

## 2. Starting hands come up exactly as often as the maths says

These rates are known exactly from counting. A deal that leaned towards big pairs or "action" hands
would drift away from them. Measured on the first two cards of each shuffled deck.

| Starting hand | Exact chance | Measured | Off by (std. errors) | |
|---|---|---|---|---|
| Any pocket pair | 5.882% | 5.850% | -1.37 | ✅ Pass |
| Suited cards | 23.529% | 23.538% | 0.20 | ✅ Pass |
| Pocket aces | 0.452% | 0.458% | 0.78 | ✅ Pass |

A result within ±4 standard errors is ordinary luck.

## 3. No seat is luckier than another

Cards are dealt one at a time around a 6-seat table, twice. If the shuffle had a pattern, some seats
would catch pairs or aces more often than others.

| Seat (1 = left of the button) | Pocket pairs | Off by | Pocket aces | Off by | |
|---|---|---|---|---|---|
| 1 | 5.844% | -1.62 | 0.442% | -1.58 | ✅ Pass |
| 2 | 5.867% | -0.64 | 0.458% | 0.84 | ✅ Pass |
| 3 | 5.876% | -0.26 | 0.452% | -0.10 | ✅ Pass |
| 4 | 5.882% | -0.02 | 0.452% | -0.01 | ✅ Pass |
| 5 | 5.875% | -0.30 | 0.454% | 0.20 | ✅ Pass |
| 6 | 5.845% | -1.57 | 0.448% | -0.73 | ✅ Pass |

## 4. The "verify this hand" shuffle is just as fair

Online and in "verify" mode the deck is shuffled from seeds that are revealed after the hand, so a player
can re-shuffle it themselves and confirm nothing was swapped. That path turns the seeds into random
numbers with HMAC-SHA256. Same grid test, 250,000 decks, each from fresh seeds.

| Check | p-value | |
|---|---|---|
| Whole grid | 0.0228 | ✅ Pass |
| Most unusual single card (9h), adjusted | 0.9541 | ✅ Pass |

Took 14.9 s.

## 5. The test can actually catch a bad shuffle

A test that passes everything proves nothing. So we also run two shuffles with well-known bugs,
mistakes that have shipped in real card games, and the same test has to fail them hard.

| Broken shuffle | What is wrong with it | p-value | Caught? |
|---|---|---|---|
| "Swap with anything" | Each card swaps with any position, not just the unshuffled ones, so some orders come up more often | < 0.000000000001 | ✅ Pass |
| "Small number, squeezed" | Picks positions from 0–255 with %, which favours low positions | < 0.000000000001 | ✅ Pass |

Each control used 100,000 shuffles, a tenth of the fair test, and was still caught.

## 6. The right hand always wins

Fair cards only matter if the game reads them correctly. We score **every possible** 5-card hand and
**every possible** 7-card hand (your two cards plus the five on the board) and count how many of each kind
there are. These totals are known exactly, so the counts have to match to the last hand. No sampling,
no luck involved.

| Hand | All 5-card hands | Expected | All 7-card hands | Expected |
|---|---|---|---|---|
| High card | 1,302,540 | 1,302,540 | 23,294,460 | 23,294,460 |
| Pair | 1,098,240 | 1,098,240 | 58,627,800 | 58,627,800 |
| Two pair | 123,552 | 123,552 | 31,433,400 | 31,433,400 |
| Three of a kind | 54,912 | 54,912 | 6,461,620 | 6,461,620 |
| Straight | 10,200 | 10,200 | 6,180,020 | 6,180,020 |
| Flush | 5,108 | 5,108 | 4,047,644 | 4,047,644 |
| Full house | 3,744 | 3,744 | 3,473,184 | 3,473,184 |
| Four of a kind | 624 | 624 | 224,848 | 224,848 |
| Straight flush (not royal) | 36 | 36 | 37,260 | 37,260 |
| Royal flush | 4 | 4 | 4,324 | 4,324 |
| **Total** | 2,598,960 | 2,598,960 | 133,784,560 | 133,784,560 |

5-card count: ✅ Pass (0.5 s). 7-card count: ✅ Pass (3.9 s).

The unit tests go further: they check the fast scorer against a slow, obviously-correct one on
about 80,000 random hands, including which of two hands wins and when they tie, and a fuzz test replays
thousands of random showdowns to confirm the pot always goes to the hand the slow scorer picks.

## 7. "Verify this hand" catches tampering

Before a hand, the server publishes a *commitment*: a fingerprint (SHA-256) of a secret seed. After the
hand it reveals the seed. Anyone can then fingerprint the seed to check it is the one promised, and re-run
the shuffle to check the cards dealt are the cards that seed produces.

| Scenario | Verifier says | |
|---|---|---|
| Honest deal | verified | ✅ Pass |
| Server swaps in a different seed afterwards | commitment-mismatch | ✅ Pass |
| Two cards swapped in the dealt deck | deck-mismatch | ✅ Pass |
| Fixed test vector (below) gives the recorded cards | 4h 5c 2h Tc Ad 4s 8h Jh Kc | ✅ Pass |

**Test vector**, for anyone writing their own verifier in another language:

```
scheme       poker-shuffle-v1
server seed  000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f
commitment   630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd
client seeds ["abcd"]
hand id      golden-1
first cards  4h 5c 2h Tc Ad 4s 8h Jh Kc
```

The full recipe is in [docs/FAIRNESS.md](../docs/FAIRNESS.md).
