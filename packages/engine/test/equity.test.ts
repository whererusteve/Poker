import { describe, expect, it } from 'vitest';
import { describeAgainst, evaluate, exactEquity, parseCards, referenceEvaluate, shuffledDeck } from '../src/index';
import { makeHand, play, seededSource } from './helpers';

const c = parseCards;

describe('exact equity', () => {
  it('counts outs on the turn: a made straight against a flush draw', () => {
    // Hero has Broadway. The villain holds one spade, so any of the 9 spades left makes a flush.
    // (A five gives the villain a wheel, which still loses to Broadway.)
    const r = exactEquity([c('Jh Th'), c('3s 4d')], c('As Ks Qs 2d'));
    expect(r.boards).toBe(44);
    expect(r.win[0]).toBeCloseTo(35 / 44, 12);
    expect(r.win[1]).toBeCloseTo(9 / 44, 12);
    expect(r.tie).toEqual([0, 0]);
  });

  it('knows a made flush beats a straight with one card to come', () => {
    const r = exactEquity([c('Jh Th'), c('3s 4s')], c('As Ks Qs 2d'));
    expect(r.equity).toEqual([0, 1]);
  });

  it('is 100% or 0% once the board is complete', () => {
    const r = exactEquity([c('Ah Ad'), c('Kc Kd')], c('2s 7h 9c Js 3d'));
    expect(r.boards).toBe(1);
    expect(r.equity).toEqual([1, 0]);
  });

  it('splits when the board plays for everyone', () => {
    const r = exactEquity([c('2c 3d'), c('2h 3s')], c('Ah Kh Qh Jh Th'));
    expect(r.equity).toEqual([0.5, 0.5]);
    expect(r.tie).toEqual([1, 1]);
  });

  it('gives mirror-image hands identical chances before the flop', () => {
    const r = exactEquity([c('Ah Kh'), c('Ad Kd')], []);
    expect(r.boards).toBe(1_712_304);
    expect(r.equity[0]).toBeCloseTo(0.5, 12);
    expect(r.win[0]).toBeCloseTo(r.win[1]!, 12);
  });

  it('puts pocket aces at about 4 to 1 over pocket kings', () => {
    const r = exactEquity([c('As Ah'), c('Ks Kh')], []);
    expect(r.equity[0]).toBeGreaterThan(0.8);
    expect(r.equity[0]).toBeLessThan(0.84);
  });

  it('matches a slow brute-force count on random multiway flop spots', () => {
    const rng = seededSource('equity-brute');
    for (let trial = 0; trial < 6; trial++) {
      const deck = shuffledDeck(rng);
      const hands = [deck.slice(0, 2), deck.slice(2, 4), deck.slice(4, 6)];
      const board = deck.slice(6, 9);
      const fast = exactEquity(hands, board);

      const rest = deck.slice(9);
      const share = [0, 0, 0];
      let boards = 0;
      for (let i = 0; i < rest.length; i++)
        for (let j = i + 1; j < rest.length; j++) {
          const full = [...board, rest[i]!, rest[j]!];
          const scores = hands.map((h) => referenceEvaluate([...h, ...full]));
          const best = Math.max(...scores);
          const winners = scores.filter((s) => s === best).length;
          scores.forEach((s, p) => {
            if (s === best) share[p]! += 1 / winners;
          });
          boards++;
        }
      expect(fast.boards).toBe(boards);
      fast.equity.forEach((e, p) => expect(e).toBeCloseTo(share[p]! / boards, 12));
    }
  });

  it('always shares out exactly the whole pot', () => {
    const r = exactEquity([c('7c 7d'), c('Ah Ks'), c('Qc Jc')], c('Tc 9h 2c'));
    expect(r.equity.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it('rejects duplicate cards and odd board sizes', () => {
    expect(() => exactEquity([c('Ah Kh'), c('Ah Qd')], [])).toThrow();
    expect(() => exactEquity([c('Ah Kh'), c('Qd Qc')], c('2c 3c'))).toThrow();
  });
});

describe('describing the winning hand', () => {
  const score = (s: string) => evaluate(c(s));

  it('leaves the description alone when the category already decides it', () => {
    expect(describeAgainst(score('4h 4d Ac 9s 2c 7d 8h'), [score('Kh Qd Jc 9h 2s 7c 5h')])).toBe('Pair of Fours');
  });

  it('names the kicker when the same pair loses on kickers', () => {
    expect(describeAgainst(score('4h 4d Ac 9s 2c'), [score('4c 4s Kc 9h 2s')])).toBe('Pair of Fours, Ace kicker');
    expect(describeAgainst(score('4h 4d Ac Ks 2c'), [score('4c 4s Ad Qh 2s')])).toBe('Pair of Fours, Ace-King kickers');
  });

  it('spells out high cards and flushes down to the deciding card', () => {
    expect(describeAgainst(score('Ah Kd 9c 7s 2c'), [score('As Qd 9h 7d 2s')])).toBe('Ace-King high');
    expect(describeAgainst(score('Ah Qh 9h 7h 2h'), [score('Ac Jc 9c 7c 2c')])).toBe('Flush, Ace-Queen high');
  });

  it('names the kicker for two pair', () => {
    expect(describeAgainst(score('Ah Ad Kc Ks Qc'), [score('As Ac Kh Kd Jc')])).toBe('Two pair, Aces and Kings, Queen kicker');
  });

  it('shows up in the pot award when a hand is won on a kicker', () => {
    // Both players have a pair of fours from the board; the Ace beats the King.
    const hand = makeHand({ stacks: [1000, 1000], hole: ['Ah 2c', 'Kd 3c'], board: '4h 4d 9s 7c Jd' });
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'check' }],
    ]);
    for (let i = 0; i < 6; i++) hand.act(hand.seatToAct!, { type: 'check' });
    const award = hand.publicView().events.find((e) => e.type === 'pot-awarded');
    expect(award && award.type === 'pot-awarded' && award.description).toBe('Pair of Fours, Ace kicker');
  });
});
