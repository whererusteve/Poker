import { RANK_NAMES, RANK_PLURALS, rankOf, suitOf, type Card } from './cards';

/**
 * Hand evaluation.
 *
 * `evaluate(cards)` takes 5, 6 or 7 cards and returns a single number, the
 * hand's score. A higher score is a better hand and equal scores tie, so a
 * showdown is just "biggest number wins".
 *
 * Score layout (fits comfortably in 24 bits):
 *   bits 20-23  category (0 = high card ... 8 = straight flush)
 *   bits 0-19   up to five ranks, 4 bits each, most important first
 */

export const HandCategory = {
  HighCard: 0,
  Pair: 1,
  TwoPair: 2,
  Trips: 3,
  Straight: 4,
  Flush: 5,
  FullHouse: 6,
  Quads: 7,
  StraightFlush: 8,
} as const;
export type HandCategory = (typeof HandCategory)[keyof typeof HandCategory];

export const CATEGORY_NAMES = [
  'High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight',
  'Flush', 'Full house', 'Four of a kind', 'Straight flush',
] as const;

const CATEGORY_SHIFT = 20;
const ACE = 12;

export const categoryOf = (score: number): HandCategory => (score >>> CATEGORY_SHIFT) as HandCategory;
export const isRoyalFlush = (score: number): boolean =>
  categoryOf(score) === HandCategory.StraightFlush && ((score >>> 16) & 0xf) === ACE;

function popcount(x: number): number {
  x -= (x >>> 1) & 0x5555;
  x = (x & 0x3333) + ((x >>> 2) & 0x3333);
  x = (x + (x >>> 4)) & 0x0f0f;
  return (x + (x >>> 8)) & 0x1f;
}

const highBit = (x: number): number => 31 - Math.clz32(x);

/** Highest rank of a 5-in-a-row run in a 13-bit rank mask, or -1. Handles the A-2-3-4-5 wheel. */
function straightHigh(mask: number): number {
  const m = (mask << 1) | ((mask >>> ACE) & 1); // bit 0 stands in for a low ace
  const runs = m & (m >>> 1) & (m >>> 2) & (m >>> 3) & (m >>> 4);
  return runs === 0 ? -1 : highBit(runs) + 3;
}

/** Pack the top `n` ranks of a mask into nibbles, highest first. */
function packTop(mask: number, n: number): number {
  let out = 0;
  for (let i = 0; i < n; i++) {
    const b = highBit(mask);
    out = (out << 4) | b;
    mask &= ~(1 << b);
  }
  return out;
}

/**
 * Score from four 13-bit masks, one per suit (bit r set = that suit holds rank r).
 * This is the fast core; the exhaustive 133-million-hand check calls it directly.
 */
export function evaluateMasks(clubs: number, diamonds: number, hearts: number, spades: number): number {
  const all = clubs | diamonds | hearts | spades;

  let flush = 0;
  if (popcount(clubs) >= 5) flush = clubs;
  else if (popcount(diamonds) >= 5) flush = diamonds;
  else if (popcount(hearts) >= 5) flush = hearts;
  else if (popcount(spades) >= 5) flush = spades;

  if (flush) {
    const sf = straightHigh(flush);
    if (sf >= 0) return (HandCategory.StraightFlush << CATEGORY_SHIFT) | (sf << 16);
  }

  const quads = clubs & diamonds & hearts & spades;
  if (quads) {
    const q = highBit(quads);
    return (HandCategory.Quads << CATEGORY_SHIFT) | (q << 16) | (highBit(all & ~(1 << q)) << 12);
  }

  const trips =
    (clubs & diamonds & hearts) | (clubs & diamonds & spades) |
    (clubs & hearts & spades) | (diamonds & hearts & spades);
  const pairs =
    (clubs & diamonds) | (clubs & hearts) | (clubs & spades) |
    (diamonds & hearts) | (diamonds & spades) | (hearts & spades);

  if (trips) {
    const t = highBit(trips);
    const rest = pairs & ~(1 << t);
    if (rest) return (HandCategory.FullHouse << CATEGORY_SHIFT) | (t << 16) | (highBit(rest) << 12);
  }

  if (flush) return (HandCategory.Flush << CATEGORY_SHIFT) | packTop(flush, 5);

  const st = straightHigh(all);
  if (st >= 0) return (HandCategory.Straight << CATEGORY_SHIFT) | (st << 16);

  if (trips) {
    const t = highBit(trips);
    return (HandCategory.Trips << CATEGORY_SHIFT) | (t << 16) | (packTop(all & ~(1 << t), 2) << 8);
  }

  if (pairs) {
    const p1 = highBit(pairs);
    const rest = pairs & ~(1 << p1);
    if (rest) {
      const p2 = highBit(rest);
      const kicker = highBit(all & ~(1 << p1) & ~(1 << p2));
      return (HandCategory.TwoPair << CATEGORY_SHIFT) | (p1 << 16) | (p2 << 12) | (kicker << 8);
    }
    return (HandCategory.Pair << CATEGORY_SHIFT) | (p1 << 16) | (packTop(all & ~(1 << p1), 3) << 4);
  }

  return packTop(all, 5);
}

/** Score 5, 6 or 7 distinct cards. */
export function evaluate(cards: readonly Card[]): number {
  if (cards.length < 5 || cards.length > 7) {
    throw new RangeError(`evaluate needs 5 to 7 cards, got ${cards.length}`);
  }
  const masks = [0, 0, 0, 0];
  let seen = 0n;
  for (const c of cards) {
    const bit = 1n << BigInt(c);
    if (seen & bit) throw new RangeError(`Duplicate card ${c}`);
    seen |= bit;
    masks[suitOf(c)]! |= 1 << rankOf(c);
  }
  return evaluateMasks(masks[0]!, masks[1]!, masks[2]!, masks[3]!);
}

/** Compare two scores: positive if a wins, negative if b wins, 0 for a tie. */
export const compareScores = (a: number, b: number): number => a - b;

function ranksIn(score: number): number[] {
  return [16, 12, 8, 4, 0].map((s) => (score >>> s) & 0xf);
}

/** "Full house, Kings full of Sevens", "Flush, Ace high", "Straight, Five high". */
export function describeScore(score: number): string {
  const cat = categoryOf(score);
  const [r1, r2] = ranksIn(score) as [number, number, number, number, number];
  switch (cat) {
    case HandCategory.StraightFlush:
      return r1 === ACE ? 'Royal flush' : `Straight flush, ${RANK_NAMES[r1]} high`;
    case HandCategory.Quads:
      return `Four of a kind, ${RANK_PLURALS[r1]}`;
    case HandCategory.FullHouse:
      return `Full house, ${RANK_PLURALS[r1]} full of ${RANK_PLURALS[r2]}`;
    case HandCategory.Flush:
      return `Flush, ${RANK_NAMES[r1]} high`;
    case HandCategory.Straight:
      return `Straight, ${RANK_NAMES[r1]} high`;
    case HandCategory.Trips:
      return `Three of a kind, ${RANK_PLURALS[r1]}`;
    case HandCategory.TwoPair:
      return `Two pair, ${RANK_PLURALS[r1]} and ${RANK_PLURALS[r2]}`;
    case HandCategory.Pair:
      return `Pair of ${RANK_PLURALS[r1]}`;
    default:
      return `${RANK_NAMES[r1]} high`;
  }
}

/**
 * Describe a winning hand, adding the kicker when that's what beat the others.
 * "Pair of Fours" against a weaker hand, but "Pair of Fours, Ace kicker" when
 * the loser also had a pair of fours. High cards and flushes list ranks down to
 * the one that decided it: "Ace-King high", "Flush, Ace-Queen high".
 */
export function describeAgainst(score: number, others: readonly number[]): string {
  const base = describeScore(score);
  const close = others.filter((o) => o < score && describeScore(o) === base);
  if (close.length === 0) return base;
  const rival = Math.max(...close);
  const mine = ranksIn(score);
  const theirs = ranksIn(rival);
  const decider = mine.findIndex((r, i) => r !== theirs[i]);
  const cat = categoryOf(score);
  if (cat === HandCategory.HighCard || cat === HandCategory.Flush) {
    const ranks = mine.slice(0, decider + 1).map((r) => RANK_NAMES[r]).join('-');
    return cat === HandCategory.Flush ? `Flush, ${ranks} high` : `${ranks} high`;
  }
  // Pairs, two pair, trips, quads: the made ranks come first, then the kickers.
  const made = cat === HandCategory.TwoPair ? 2 : 1;
  const kickers = mine.slice(made, decider + 1).map((r) => RANK_NAMES[r]);
  return `${base}, ${kickers.join('-')} ${kickers.length === 1 ? 'kicker' : 'kickers'}`;
}

/** The five cards that make the best hand, for highlighting on the table. */
export function bestFiveCards(cards: readonly Card[]): Card[] {
  const target = evaluate(cards);
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const five = [cards[a]!, cards[b]!, cards[c]!, cards[d]!, cards[e]!];
            if (evaluate(five) === target) return five;
          }
  throw new Error('unreachable: no five-card subset matches the hand score');
}
