import { describe, expect, it } from 'vitest';
import {
  chiSquarePositionTable,
  chiSquareUniform,
  freshDeck,
  isCompleteDeck,
  randomInt,
  shuffle,
  shuffledDeck,
  type Card,
  type RandomSource,
} from '../src/index';
import { seededSource } from './helpers';

/**
 * These tests use a fixed seed so they give the same answer every run. The
 * statistical check still means something: a biased algorithm is biased for
 * any seed. The negative controls prove the check can catch real bias.
 */

const SHUFFLES = 20_000;

function positionTable(make: (src: RandomSource) => Card[], src: RandomSource, n = SHUFFLES): Float64Array {
  const table = new Float64Array(52 * 52);
  for (let s = 0; s < n; s++) {
    const deck = make(src);
    for (let pos = 0; pos < 52; pos++) table[deck[pos]! * 52 + pos]!++;
  }
  return table;
}

/** The classic mistake: swap every card with ANY position. Some orders come up more than others. */
function naiveShuffle(src: RandomSource): Card[] {
  const a = freshDeck();
  for (let i = 0; i < a.length; i++) {
    const j = randomInt(src, a.length);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** The other classic mistake: a small random number squeezed with %, which favours low results. */
function byteModuloShuffle(src: RandomSource): Card[] {
  const a = freshDeck();
  for (let i = a.length - 1; i > 0; i--) {
    const j = (src.nextUint32() & 0xff) % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

describe('shuffle', () => {
  it('returns every card exactly once and leaves the input alone', () => {
    const input = freshDeck();
    const out = shuffle(input, seededSource('perm'));
    expect(isCompleteDeck(out)).toBe(true);
    expect(input).toEqual(freshDeck());
    expect(out).not.toEqual(input);
  });

  it('isCompleteDeck catches short, duplicated and out-of-range decks', () => {
    expect(isCompleteDeck(freshDeck().slice(1))).toBe(false);
    expect(isCompleteDeck([...freshDeck().slice(1), 1])).toBe(false);
    expect(isCompleteDeck([...freshDeck().slice(1), 52])).toBe(false);
  });

  it('puts every card in every position equally often (chi-square, 52 × 52)', () => {
    const result = chiSquarePositionTable(positionTable(shuffledDeck, seededSource('uniform')));
    expect(result.degreesOfFreedom).toBe(51 * 51);
    expect(result.pValue).toBeGreaterThan(0.001);
    expect(result.worstCard.pValue * 52).toBeGreaterThan(0.001); // Bonferroni across 52 cards
  });

  it('produces all 24 orders of a 4-card deck equally often', () => {
    const src = seededSource('four');
    const counts = new Map<string, number>();
    for (let i = 0; i < 48_000; i++) {
      const key = shuffle([0, 1, 2, 3], src).join('');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(24);
    expect(chiSquareUniform([...counts.values()]).pValue).toBeGreaterThan(0.001);
  });

  describe('negative controls: the test must catch broken shuffles', () => {
    it('catches the naive swap-with-anything shuffle', () => {
      const result = chiSquarePositionTable(positionTable(naiveShuffle, seededSource('naive')));
      expect(result.pValue).toBeLessThan(1e-6);
    });

    it('catches modulo bias from a too-small random number', () => {
      const result = chiSquarePositionTable(positionTable(byteModuloShuffle, seededSource('mod')));
      expect(result.pValue).toBeLessThan(1e-6);
    });
  });
});
