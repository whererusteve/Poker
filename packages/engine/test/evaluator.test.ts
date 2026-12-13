import { describe, expect, it } from 'vitest';
import {
  bestFiveCards,
  cardToString,
  categoryOf,
  describeScore,
  evaluate,
  HandCategory,
  isRoyalFlush,
  parseCards,
  referenceEvaluate,
  shuffledDeck,
} from '../src/index';
import { seededSource } from './helpers';

const score = (cards: string) => evaluate(parseCards(cards));

describe('hand ranking', () => {
  it('orders the nine categories correctly', () => {
    const ladder = [
      'As Ks Qs Js Ts', // royal flush
      '9h 8h 7h 6h 5h', // straight flush
      '7c 7d 7h 7s 2c', // quads
      'Kc Kd Kh 2s 2c', // full house
      'Ad Jd 8d 6d 3d', // flush
      'Tc 9d 8h 7s 6c', // straight
      'Qc Qd Qh 9s 2c', // trips
      'Jc Jd 4h 4s Ac', // two pair
      'Ac Ad 9h 7s 3c', // pair
      'Ac Kd 9h 7s 3c', // high card
    ].map(score);
    for (let i = 1; i < ladder.length; i++) expect(ladder[i - 1]).toBeGreaterThan(ladder[i]!);
    expect(isRoyalFlush(ladder[0]!)).toBe(true);
    expect(isRoyalFlush(ladder[1]!)).toBe(false);
  });

  it('treats A-2-3-4-5 as a five-high straight', () => {
    const wheel = score('Ac 2d 3h 4s 5c');
    expect(categoryOf(wheel)).toBe(HandCategory.Straight);
    expect(describeScore(wheel)).toBe('Straight, Five high');
    expect(score('2d 3h 4s 5c 6c')).toBeGreaterThan(wheel);
    expect(score('Ac Kd Qh Js Tc')).toBeGreaterThan(score('Kd Qh Js Tc 9c'));
  });

  it('does not wrap straights around the ace (Q-K-A-2-3 is not a straight)', () => {
    expect(categoryOf(score('Qc Kd Ah 2s 3c'))).toBe(HandCategory.HighCard);
  });

  it('finds a steel wheel (A-5 straight flush)', () => {
    expect(describeScore(score('Ah 2h 3h 4h 5h Kd Qc'))).toBe('Straight flush, Five high');
  });

  it('uses kickers to separate the same pair', () => {
    const board = 'Ah 9c 7d 4s 2c';
    expect(score(`Ad Kc ${board}`)).toBeGreaterThan(score(`As Qc ${board}`));
  });

  it('ties when the board plays for both', () => {
    const board = 'Ah Kh Qd Jc Ts';
    expect(score(`2c 3d ${board}`)).toBe(score(`4s 5s ${board}`));
  });

  it('counterfeits a small pocket pair when the board pairs twice', () => {
    // Both players play A-A-K-K with the Q kicker; their pocket pairs do nothing.
    const board = 'Ac Ad Kh Ks Qc';
    expect(score(`2c 2d ${board}`)).toBe(score(`3c 3d ${board}`));
  });

  it('builds the best full house from two sets of trips', () => {
    expect(describeScore(score('9c 9d 9h 4c 4d 4h Ks'))).toBe('Full house, Nines full of Fours');
  });

  it('builds a full house from trips plus the higher of two pairs', () => {
    expect(describeScore(score('5c 5d 5h Qc Qd 3s 3h'))).toBe('Full house, Fives full of Queens');
  });

  it('picks the top five of six suited cards', () => {
    const six = score('Ah Jh 9h 7h 5h 2h Kc');
    expect(six).toBe(score('Ah Jh 9h 7h 5h'));
  });

  it('uses the best kicker with quads on board', () => {
    expect(score('Ac 2d 7c 7d 7h 7s 3c')).toBeGreaterThan(score('Kc 2d 7c 7d 7h 7s 3c'));
  });

  it('describes hands in plain words', () => {
    expect(describeScore(score('As Ks Qs Js Ts'))).toBe('Royal flush');
    expect(describeScore(score('Jc Jd 4h 4s Ac'))).toBe('Two pair, Jacks and Fours');
    expect(describeScore(score('Ac Ad 9h 7s 3c'))).toBe('Pair of Aces');
    expect(describeScore(score('Ac Kd 9h 7s 3c'))).toBe('Ace high');
  });

  it('finds the five cards that make the hand', () => {
    const five = bestFiveCards(parseCards('Ah Kh 2c Qh Jh 7d Th'));
    expect(five.map(cardToString).sort()).toEqual(['Ah', 'Jh', 'Kh', 'Qh', 'Th'].sort());
  });

  it('rejects the wrong number of cards and duplicates', () => {
    expect(() => evaluate(parseCards('Ac Kd 9h 7s'))).toThrow(RangeError);
    expect(() => evaluate([0, 0, 1, 2, 3])).toThrow(RangeError);
  });
});

describe('cross-check against the slow reference evaluator', () => {
  it('agrees on 40,000 random 7-card hands', () => {
    const src = seededSource('cross-7');
    for (let i = 0; i < 40_000; i++) {
      const cards = shuffledDeck(src).slice(0, 7);
      const fast = evaluate(cards);
      const slow = referenceEvaluate(cards);
      if (fast !== slow) throw new Error(`Mismatch on ${cards.map(cardToString).join(' ')}: ${fast} vs ${slow}`);
    }
  });

  it('agrees on 20,000 random 6-card and 5-card hands', () => {
    const src = seededSource('cross-56');
    for (let i = 0; i < 20_000; i++) {
      const deck = shuffledDeck(src);
      for (const n of [5, 6]) {
        const cards = deck.slice(0, n);
        expect(evaluate(cards)).toBe(referenceEvaluate(cards));
      }
    }
  });

  it('agrees on 3,000 random head-to-head comparisons', () => {
    const src = seededSource('h2h');
    for (let i = 0; i < 3_000; i++) {
      const d = shuffledDeck(src);
      const board = d.slice(4, 9);
      const a = [d[0]!, d[1]!, ...board];
      const b = [d[2]!, d[3]!, ...board];
      expect(Math.sign(evaluate(a) - evaluate(b))).toBe(Math.sign(referenceEvaluate(a) - referenceEvaluate(b)));
    }
  });
});

describe('exhaustive 5-card check', () => {
  it('reproduces the exact count of every category across all 2,598,960 hands', () => {
    const counts = new Array<number>(10).fill(0);
    const c = [0, 0, 0, 0, 0];
    for (c[0] = 0; c[0] < 52; c[0]++)
      for (c[1] = c[0] + 1; c[1] < 52; c[1]++)
        for (c[2] = c[1] + 1; c[2] < 52; c[2]++)
          for (c[3] = c[2] + 1; c[3] < 52; c[3]++)
            for (c[4] = c[3] + 1; c[4] < 52; c[4]++) {
              const s = evaluate(c);
              counts[isRoyalFlush(s) ? 9 : categoryOf(s)]!++;
            }
    expect(counts).toEqual([
      1_302_540, // high card
      1_098_240, // pair
      123_552, // two pair
      54_912, // three of a kind
      10_200, // straight
      5_108, // flush
      3_744, // full house
      624, // four of a kind
      36, // straight flush (not royal)
      4, // royal flush
    ]);
  });
});
