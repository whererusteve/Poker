import { describe, expect, it } from 'vitest';
import {
  Hand,
  randomInt,
  referenceEvaluate,
  shuffledDeck,
  type HandEvent,
  type RandomSource,
} from '../src/index';
import { randomLegalAction, seededSource } from './helpers';

/**
 * Fuzz testing: thousands of random hands with random table sizes, random
 * (often tiny) stacks and random legal decisions. After every single action
 * the invariants below must hold. This is how rule bugs in rare spots (three
 * different all-ins, a short blind, a split side pot) get caught.
 */

function randomStack(rng: RandomSource, bb: number): number {
  switch (randomInt(rng, 4)) {
    case 0:
      return 1 + randomInt(rng, bb * 2); // shorter than or close to the blinds
    case 1:
      return bb + randomInt(rng, bb * 10);
    case 2:
      return bb * 10 + randomInt(rng, bb * 100);
    default:
      return 1 + randomInt(rng, bb * 300);
  }
}

interface Coverage {
  showdowns: number;
  sidePots: number;
  splitPots: number;
  uncalledReturns: number;
  shortAllInRaises: number;
  runouts: number;
}

function runRandomHand(rng: RandomSource, index: number, seen: Coverage): void {
  const n = 2 + randomInt(rng, 8);
  const bb = [2, 10, 100, 25][randomInt(rng, 4)]!;
  const sb = Math.max(1, Math.floor(bb / 2));
  const stacks = Array.from({ length: n }, () => randomStack(rng, bb));
  const deck = shuffledDeck(rng);
  const posts = randomInt(rng, 4) === 0 ? Array.from({ length: n }, (_, i) => i).filter(() => randomInt(rng, 3) === 0) : [];
  const hand = new Hand({
    handId: `fuzz-${index}`,
    players: stacks.map((stack, i) => ({ id: `p${i}`, stack })),
    button: randomInt(rng, n),
    smallBlind: sb,
    bigBlind: bb,
    deck,
    // About one hand in four has someone joining and posting a big blind.
    posts,
  });
  const total = stacks.reduce((a, b) => a + b, 0);
  const describe = () => `hand ${index}: n=${n} stacks=${stacks.join(',')} blinds=${sb}/${bb} posts=${posts.join(',')}`;

  let steps = 0;
  while (!hand.isComplete) {
    const view = hand.publicView();
    const inPlay = view.players.reduce((s, p) => s + p.stack, 0) + view.pot;
    if (inPlay !== total) throw new Error(`Chips not conserved mid-hand (${inPlay} vs ${total}), ${describe()}`);
    if (view.players.some((p) => p.stack < 0)) throw new Error(`Negative stack, ${describe()}`);

    const legal = hand.legalActions();
    if (!legal) throw new Error(`Hand not complete but nobody to act, ${describe()}`);
    const me = view.players[legal.seat]!;
    if (me.folded || me.allIn) throw new Error(`Folded or all-in seat asked to act, ${describe()}`);
    if (!legal.canCheck && legal.toCall <= 0) throw new Error(`Bad toCall ${legal.toCall}, ${describe()}`);
    if (legal.canBetOrRaise && !(legal.minTo > view.currentBet && legal.minTo <= legal.maxTo)) {
      throw new Error(`Bad raise range ${legal.minTo}..${legal.maxTo} over ${view.currentBet}, ${describe()}`);
    }
    if (view.players.some((p) => p.holeCards !== null)) {
      throw new Error(`Hole cards visible before showdown, ${describe()}`);
    }

    hand.act(legal.seat, randomLegalAction(hand, rng));
    if (++steps > 300) throw new Error(`Hand did not finish in 300 actions, ${describe()}`);
  }

  const result = hand.handResult!;
  expect(result.stacks.reduce((a, b) => a + b, 0)).toBe(total);
  expect(result.stacks.every((s) => s >= 0)).toBe(true);

  const view = hand.publicView();
  const events = view.events;
  const committed = view.players.reduce((s, p) => s + p.committedTotal, 0);
  const awarded = events
    .filter((e): e is Extract<HandEvent, { type: 'pot-awarded' }> => e.type === 'pot-awarded')
    .reduce((s, e) => s + e.amount, 0);
  const returned = events
    .filter((e): e is Extract<HandEvent, { type: 'uncalled-returned' }> => e.type === 'uncalled-returned')
    .reduce((s, e) => s + e.amount, 0);
  expect(awarded + returned).toBe(committed);

  if (result.wentToShowdown) seen.showdowns++;
  for (const e of events) {
    if (e.type === 'pot-awarded' && e.potIndex > 0) seen.sidePots++;
    if (e.type === 'pot-awarded' && e.winners.length > 1) seen.splitPots++;
    if (e.type === 'uncalled-returned') seen.uncalledReturns++;
    if (e.type === 'all-in-runout') seen.runouts++;
    if (e.type === 'action' && e.allIn && e.action === 'raise' && !e.fullRaise) seen.shortAllInRaises++;
  }

  const live = view.players.filter((p) => !p.folded);
  for (const e of events) {
    if (e.type !== 'pot-awarded') continue;
    expect(e.shares.reduce((a, b) => a + b, 0)).toBe(e.amount);
    expect(Math.max(...e.shares) - Math.min(...e.shares)).toBeLessThanOrEqual(1);
    for (const w of e.winners) expect(e.eligible).toContain(w);
    if (e.byShowdown) {
      // Independent check of who should win, using the slow reference evaluator.
      const board = view.board;
      const scores = e.eligible.map((s) => referenceEvaluate([...view.players[s]!.holeCards!, ...board]));
      const best = Math.max(...scores);
      const expected = e.eligible.filter((_, i) => scores[i] === best).sort((a, b) => a - b);
      expect([...e.winners].sort((a, b) => a - b)).toEqual(expected);
    }
  }

  // Folded players' cards stay hidden; live players' cards show only after a showdown or runout.
  for (const p of view.players) {
    if (p.folded) expect(p.holeCards).toBeNull();
  }
  if (result.wentToShowdown) {
    expect(view.board).toHaveLength(5);
    for (const p of live) expect(p.holeCards).not.toBeNull();
  } else {
    expect(live).toHaveLength(1);
    expect(live[0]!.holeCards).toBeNull();
  }

  // The verification record matches what actually came off the deck.
  const dealt = hand.dealtCards();
  expect(dealt).toEqual(deck.slice(0, dealt.length));
  expect(dealt.length).toBe(2 * n + (view.board.length === 0 ? 0 : view.board.length + (view.board.length - 2)));
}

describe('random play (fuzz test)', () => {
  it('keeps every invariant across 4,000 random hands', () => {
    const rng = seededSource('fuzz-hands');
    const seen: Coverage = { showdowns: 0, sidePots: 0, splitPots: 0, uncalledReturns: 0, shortAllInRaises: 0, runouts: 0 };
    for (let i = 0; i < 4_000; i++) runRandomHand(rng, i, seen);
    // Make sure the random play actually reached the tricky spots, not just easy folds.
    for (const [spot, count] of Object.entries(seen)) {
      expect(count, `fuzzing never produced: ${spot}`).toBeGreaterThan(20);
    }
  });
});
