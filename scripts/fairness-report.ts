/**
 * Fairness report: run with `npm run fairness` (about a minute) or
 * `npm run fairness:quick` (a few seconds, smaller samples).
 *
 * It shuffles a very large number of decks with the real cryptographic random
 * source, measures them, and writes the results to reports/fairness-report.md
 * in plain language. It exits with an error code if any check fails, so it can
 * gate a release.
 *
 * Why a script as well as the unit tests? The unit tests use a fixed, repeatable
 * random stream so they give the same answer every run. This report uses the
 * live random source that real games use, at a much bigger scale.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CryptoRandomSource,
  FAIRNESS_SCHEME,
  SEVEN_CARD_EXPECTED,
  cardToString,
  chiSquarePositionTable,
  commitTo,
  deckFromSeeds,
  evaluate,
  exhaustiveSevenCardCounts,
  freshDeck,
  newClientSeed,
  newServerSeed,
  proportionZScore,
  provablyFairDeal,
  randomInt,
  rankOf,
  shuffledDeck,
  suitOf,
  verifyDeal,
  type Card,
  type RandomSource,
} from '../packages/engine/src/index';

const quick = process.argv.includes('--quick');
const SHUFFLES = quick ? 100_000 : 1_000_000;
const SEEDED_SHUFFLES = quick ? 50_000 : 250_000;
const CONTROL_SHUFFLES = 100_000;
const SEATS = 6;

/** A test fails if its p-value is below this. 1 in 1,000 by pure chance, so a rare false alarm is possible. */
const ALPHA = 0.001;
/** A frequency is flagged if it sits more than this many standard errors from the exact answer. */
const Z_LIMIT = 4;

interface Check {
  name: string;
  pass: boolean;
}
const checks: Check[] = [];
const out: string[] = [];
const line = (s = '') => out.push(s);
const record = (name: string, pass: boolean) => {
  checks.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
  return pass ? '✅ Pass' : '❌ Fail';
};
const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (x: number, digits = 3) => `${(x * 100).toFixed(digits)}%`;
const pv = (p: number) => (p < 1e-12 ? '< 0.000000000001' : p < 0.0001 ? p.toExponential(2) : p.toFixed(4));
const time = <T>(fn: () => T): [T, number] => {
  const t = performance.now();
  const r = fn();
  return [r, (performance.now() - t) / 1000];
};

function positionTable(make: () => Card[], n: number): Float64Array {
  const table = new Float64Array(52 * 52);
  for (let s = 0; s < n; s++) {
    const deck = make();
    for (let pos = 0; pos < 52; pos++) table[deck[pos]! * 52 + pos]!++;
  }
  return table;
}

// Two deliberately broken shuffles. A good test must catch them.
function naiveShuffle(src: RandomSource): Card[] {
  const a = freshDeck();
  for (let i = 0; i < a.length; i++) {
    const j = randomInt(src, a.length);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
function byteModuloShuffle(src: RandomSource): Card[] {
  const a = freshDeck();
  for (let i = a.length - 1; i > 0; i--) {
    const j = (src.nextUint32() & 0xff) % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function gitCommit(): string {
  try {
    const run = (cmd: string) => execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const dirty = run('git status --porcelain -- packages scripts package.json package-lock.json') !== '';
    return run('git rev-parse --short HEAD') + (dirty ? ' + uncommitted changes' : '');
  } catch {
    return 'unknown';
  }
}

// ---------------------------------------------------------------------------

const started = new Date();
const crypto = new CryptoRandomSource();

line('# Fairness report');
line();
line(`Generated ${started.toISOString()} · ${quick ? 'quick run' : 'full run'} · engine commit \`${gitCommit()}\``);
line(`· Node ${process.version} on ${process.platform}/${process.arch} · deal scheme \`${FAIRNESS_SCHEME}\``);
line();
line('This report is produced by `npm run fairness`. Anyone can run it and get their own copy.');
line('Every check says what it is looking for in plain language, then shows the numbers.');
line();
line('**How to read a p-value.** It answers: *if the shuffle really is fair, how surprising are these results?*');
line(`Fair results land anywhere between 0 and 1, and a check fails only below ${ALPHA} (1 in 1,000).`);
line('A real flaw drives the number to almost exactly zero, every single run. Because this report uses live');
line('randomness, a fair shuffle will still trip one of these checks about once in 200 runs. If that happens, run it');
line('again: a fluke goes away, a real bias does not.');
line();

// 1. Shuffle uniformity -------------------------------------------------------
console.log(`Shuffling ${fmt(SHUFFLES)} decks with the live random source...`);
const holePairs = { pair: 0, suited: 0, aces: 0 };
const seatPairs = new Array<number>(SEATS).fill(0);
const seatAces = new Array<number>(SEATS).fill(0);
const [liveTable, liveSecs] = time(() =>
  positionTable(() => {
    const deck = shuffledDeck(crypto);
    const a = deck[0]!, b = deck[1]!;
    if (rankOf(a) === rankOf(b)) holePairs.pair++;
    if (suitOf(a) === suitOf(b)) holePairs.suited++;
    if (rankOf(a) === 12 && rankOf(b) === 12) holePairs.aces++;
    // The table deals one card at a time around the table, twice: seat k gets cards k and k + SEATS.
    for (let k = 0; k < SEATS; k++) {
      const x = deck[k]!, y = deck[k + SEATS]!;
      if (rankOf(x) === rankOf(y)) seatPairs[k]!++;
      if (rankOf(x) === 12 && rankOf(y) === 12) seatAces[k]!++;
    }
    return deck;
  }, SHUFFLES),
);
const live = chiSquarePositionTable(liveTable);
const worstAdjusted = Math.min(1, live.worstCard.pValue * 52);

line('## 1. Every card is equally likely to land in every position');
line();
line(`We shuffled **${fmt(SHUFFLES)}** decks with the same random source the game uses and counted where each of the`);
line('52 cards ended up: a 52 × 52 grid of counts. In a fair shuffle each card lands in each spot about');
line(`${fmt(Math.round(SHUFFLES / 52))} times, give or take ordinary luck. A rigged or sloppy shuffle shows up as cards that`);
line('favour the top or bottom of the deck.');
line();
line('| Check | Result | p-value | |');
line('|---|---|---|---|');
line(
  `| Whole grid (chi-square ${live.statistic.toFixed(0)} on ${fmt(live.degreesOfFreedom)} degrees of freedom) | ` +
    `${live.pValue >= ALPHA ? 'looks fair' : 'biased'} | ${pv(live.pValue)} | ${record('Position grid, live shuffle', live.pValue >= ALPHA)} |`,
);
line(
  `| Most unusual single card (${cardToString(live.worstCard.card)}), adjusted for checking all 52 | ` +
    `${worstAdjusted >= ALPHA ? 'within normal luck' : 'biased'} | ${pv(worstAdjusted)} | ${record('Most unusual card, live shuffle', worstAdjusted >= ALPHA)} |`,
);
line();
line(`Took ${liveSecs.toFixed(1)} s.`);
line();

// 2. Starting hands -------------------------------------------------------------
line('## 2. Starting hands come up exactly as often as the maths says');
line();
line('These rates are known exactly from counting. A deal that leaned towards big pairs or "action" hands');
line('would drift away from them. Measured on the first two cards of each shuffled deck.');
line();
line('| Starting hand | Exact chance | Measured | Off by (std. errors) | |');
line('|---|---|---|---|---|');
const handRows: [string, number, number][] = [
  ['Any pocket pair', 3 / 51, holePairs.pair],
  ['Suited cards', 12 / 51, holePairs.suited],
  ['Pocket aces', 1 / 221, holePairs.aces],
];
for (const [name, exact, hits] of handRows) {
  const z = proportionZScore(hits, SHUFFLES, exact);
  line(
    `| ${name} | ${pct(exact)} | ${pct(hits / SHUFFLES)} | ${z.toFixed(2)} | ${record(`Starting hand rate: ${name}`, Math.abs(z) < Z_LIMIT)} |`,
  );
}
line();
line(`A result within ±${Z_LIMIT} standard errors is ordinary luck.`);
line();

line('## 3. No seat is luckier than another');
line();
line(`Cards are dealt one at a time around a ${SEATS}-seat table, twice. If the shuffle had a pattern, some seats`);
line('would catch pairs or aces more often than others.');
line();
line('| Seat (1 = left of the button) | Pocket pairs | Off by | Pocket aces | Off by | |');
line('|---|---|---|---|---|---|');
for (let k = 0; k < SEATS; k++) {
  const zp = proportionZScore(seatPairs[k]!, SHUFFLES, 3 / 51);
  const za = proportionZScore(seatAces[k]!, SHUFFLES, 1 / 221);
  const ok = Math.abs(zp) < Z_LIMIT && Math.abs(za) < Z_LIMIT;
  line(
    `| ${k + 1} | ${pct(seatPairs[k]! / SHUFFLES)} | ${zp.toFixed(2)} | ${pct(seatAces[k]! / SHUFFLES)} | ${za.toFixed(2)} | ${record(`Seat ${k + 1} luck`, ok)} |`,
  );
}
line();

// 4. Provably fair path ------------------------------------------------------------
console.log(`Shuffling ${fmt(SEEDED_SHUFFLES)} decks through the provably fair seed path...`);
const [seededTable, seededSecs] = time(() =>
  positionTable(
    () => deckFromSeeds({ serverSeed: newServerSeed(), clientSeeds: [newClientSeed()], handId: 'report' }),
    SEEDED_SHUFFLES,
  ),
);
const seeded = chiSquarePositionTable(seededTable);
const seededWorst = Math.min(1, seeded.worstCard.pValue * 52);

line('## 4. The "verify this hand" shuffle is just as fair');
line();
line('Online and in "verify" mode the deck is shuffled from seeds that are revealed after the hand, so a player');
line('can re-shuffle it themselves and confirm nothing was swapped. That path turns the seeds into random');
line(`numbers with HMAC-SHA256. Same grid test, ${fmt(SEEDED_SHUFFLES)} decks, each from fresh seeds.`);
line();
line('| Check | p-value | |');
line('|---|---|---|');
line(`| Whole grid | ${pv(seeded.pValue)} | ${record('Position grid, seeded shuffle', seeded.pValue >= ALPHA)} |`);
line(
  `| Most unusual single card (${cardToString(seeded.worstCard.card)}), adjusted | ${pv(seededWorst)} | ${record('Most unusual card, seeded shuffle', seededWorst >= ALPHA)} |`,
);
line();
line(`Took ${seededSecs.toFixed(1)} s.`);
line();

// 5. Negative controls ----------------------------------------------------------------
console.log('Running the deliberately broken shuffles...');
const naive = chiSquarePositionTable(positionTable(() => naiveShuffle(crypto), CONTROL_SHUFFLES));
const byteMod = chiSquarePositionTable(positionTable(() => byteModuloShuffle(crypto), CONTROL_SHUFFLES));

line('## 5. The test can actually catch a bad shuffle');
line();
line('A test that passes everything proves nothing. So we also run two shuffles with well-known bugs,');
line('mistakes that have shipped in real card games, and the same test has to fail them hard.');
line();
line('| Broken shuffle | What is wrong with it | p-value | Caught? |');
line('|---|---|---|---|');
line(
  `| "Swap with anything" | Each card swaps with any position, not just the unshuffled ones, so some orders come up more often | ${pv(naive.pValue)} | ${record('Catches naive shuffle', naive.pValue < 1e-6)} |`,
);
line(
  `| "Small number, squeezed" | Picks positions from 0–255 with %, which favours low positions | ${pv(byteMod.pValue)} | ${record('Catches modulo-biased shuffle', byteMod.pValue < 1e-6)} |`,
);
line();
line(`Each control used ${fmt(CONTROL_SHUFFLES)} shuffles, a tenth of the fair test, and was still caught.`);
line();

// 6. Hand evaluator ------------------------------------------------------------------------
console.log('Scoring every possible 5-card hand...');
const FIVE_EXPECTED = [1_302_540, 1_098_240, 123_552, 54_912, 10_200, 5_108, 3_744, 624, 36, 4];
const [fiveCounts, fiveSecs] = time(() => {
  const counts = new Array<number>(10).fill(0);
  const hand: Card[] = [0, 0, 0, 0, 0];
  for (let a = 0; a < 52; a++)
    for (let b = a + 1; b < 52; b++)
      for (let c = b + 1; c < 52; c++)
        for (let d = c + 1; d < 52; d++)
          for (let e = d + 1; e < 52; e++) {
            hand[0] = a; hand[1] = b; hand[2] = c; hand[3] = d; hand[4] = e;
            const s = evaluate(hand);
            const cat = s >>> 20;
            counts[cat === 8 && ((s >>> 16) & 0xf) === 12 ? 9 : cat]!++;
          }
  return counts;
});
console.log('Scoring every possible 7-card hand (133,784,560 of them)...');
const [sevenCounts, sevenSecs] = time(() => exhaustiveSevenCardCounts());

line('## 6. The right hand always wins');
line();
line('Fair cards only matter if the game reads them correctly. We score **every possible** 5-card hand and');
line('**every possible** 7-card hand (your two cards plus the five on the board) and count how many of each kind');
line('there are. These totals are known exactly, so the counts have to match to the last hand. No sampling,');
line('no luck involved.');
line();
line('| Hand | All 5-card hands | Expected | All 7-card hands | Expected |');
line('|---|---|---|---|---|');
for (let i = 0; i < 10; i++) {
  line(
    `| ${SEVEN_CARD_EXPECTED[i]!.name} | ${fmt(fiveCounts[i]!)} | ${fmt(FIVE_EXPECTED[i]!)} | ${fmt(sevenCounts[i]!)} | ${fmt(SEVEN_CARD_EXPECTED[i]!.count)} |`,
  );
}
const fiveOk = fiveCounts.every((c, i) => c === FIVE_EXPECTED[i]);
const sevenOk = sevenCounts.every((c, i) => c === SEVEN_CARD_EXPECTED[i]!.count);
line(
  `| **Total** | ${fmt(fiveCounts.reduce((a, b) => a + b, 0))} | 2,598,960 | ${fmt(sevenCounts.reduce((a, b) => a + b, 0))} | 133,784,560 |`,
);
line();
line(`5-card count: ${record('Exhaustive 5-card counts', fiveOk)} (${fiveSecs.toFixed(1)} s). 7-card count: ${record('Exhaustive 7-card counts', sevenOk)} (${sevenSecs.toFixed(1)} s).`);
line();
line('The unit tests go further: they check the fast scorer against a slow, obviously-correct one on');
line('about 80,000 random hands, including which of two hands wins and when they tie, and a fuzz test replays');
line('thousands of random showdowns to confirm the pot always goes to the hand the slow scorer picks.');
line();

// 7. Provably fair self-check ------------------------------------------------------------------
const { record: fair, deck } = provablyFairDeal('report-check', [newClientSeed()]);
const honest = verifyDeal(fair, deck);
const otherSeed = verifyDeal({ ...fair, serverSeed: newServerSeed() }, deck);
const swapped = deck.slice();
[swapped[0], swapped[9]] = [swapped[9]!, swapped[0]!];
const swappedResult = verifyDeal(fair, swapped);
const golden = deckFromSeeds({
  serverSeed: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  clientSeeds: ['abcd'],
  handId: 'golden-1',
});
const goldenText = golden.slice(0, 9).map(cardToString).join(' ');

line('## 7. "Verify this hand" catches tampering');
line();
line('Before a hand, the server publishes a *commitment*: a fingerprint (SHA-256) of a secret seed. After the');
line('hand it reveals the seed. Anyone can then fingerprint the seed to check it is the one promised, and re-run');
line('the shuffle to check the cards dealt are the cards that seed produces.');
line();
line('| Scenario | Verifier says | |');
line('|---|---|---|');
line(`| Honest deal | ${honest.ok ? 'verified' : honest.reason} | ${record('Honest deal verifies', honest.ok)} |`);
line(
  `| Server swaps in a different seed afterwards | ${otherSeed.ok ? 'verified' : otherSeed.reason} | ${record('Detects swapped seed', !otherSeed.ok && otherSeed.reason === 'commitment-mismatch')} |`,
);
line(
  `| Two cards swapped in the dealt deck | ${swappedResult.ok ? 'verified' : swappedResult.reason} | ${record('Detects swapped cards', !swappedResult.ok && swappedResult.reason === 'deck-mismatch')} |`,
);
line(
  `| Fixed test vector (below) gives the recorded cards | ${goldenText} | ${record('Golden test vector', goldenText === '4h 5c 2h Tc Ad 4s 8h Jh Kc')} |`,
);
line();
line('**Test vector**, for anyone writing their own verifier in another language:');
line();
line('```');
line(`scheme       ${FAIRNESS_SCHEME}`);
line('server seed  000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
line(`commitment   ${commitTo('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')}`);
line('client seeds ["abcd"]');
line('hand id      golden-1');
line(`first cards  ${goldenText}`);
line('```');
line();
line('The full recipe is in [docs/FAIRNESS.md](../docs/FAIRNESS.md).');
line();

// Summary -------------------------------------------------------------------------------------
const failed = checks.filter((c) => !c.pass);
const summary = [
  '## Summary',
  '',
  failed.length === 0
    ? `**All ${checks.length} checks passed.**`
    : `**${failed.length} of ${checks.length} checks failed:** ${failed.map((c) => c.name).join('; ')}.`,
  '',
];
out.splice(out.indexOf('## 1. Every card is equally likely to land in every position'), 0, ...summary);

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, '..', 'reports', quick ? 'fairness-report-quick.md' : 'fairness-report.md');
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, out.join('\n'));
console.log(`\n${failed.length === 0 ? 'All checks passed.' : `${failed.length} check(s) failed.`} Report written to ${file}`);
process.exitCode = failed.length === 0 ? 0 : 1;
