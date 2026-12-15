import { describe, expect, it } from 'vitest';
import { ProvablyFairDealer, exactEquity, randomInt, type Action, type RandomSource } from '@poker/engine';
import { GameController, type MatchSetup } from '../src/index';
import type { Contestant, DisplayState } from '../src/display';
import { CONTENT, ManualScheduler, seeded, seededDealer, seededFairDealer } from './support';

if (!CONTENT.ok) throw new Error(CONTENT.problems.join('\n'));
const bots = CONTENT.content.bots;

function table(n: number, withHuman: boolean): Contestant[] {
  const out: Contestant[] = withHuman ? [{ profile: null, name: 'You' }] : [];
  for (let i = out.length; i < n; i++) {
    const profile = bots[i % bots.length]!;
    out.push({ profile, name: profile.name });
  }
  return out;
}

/** A plain human stand-in: calls small bets, folds to big ones, sometimes raises. */
function autopilot(state: DisplayState, rng: RandomSource): Action {
  const legal = state.prompt!.legal;
  const me = state.seats.find((s) => s.isMe)!;
  const roll = randomInt(rng, 100);
  if (legal.canBetOrRaise && roll < 15) return { type: 'raise', to: legal.minTo };
  if (legal.canBetOrRaise && roll < 18) return { type: 'allIn' };
  if (legal.canCheck) return { type: 'check' };
  if (legal.toCall <= me.stack * 0.25 || roll < 30) return { type: 'call' };
  return { type: 'fold' };
}

interface RunResult {
  states: number;
  final: DisplayState;
}

async function runMatch(setup: MatchSetup, label: string, check: (s: DisplayState) => void): Promise<RunResult> {
  const scheduler = new ManualScheduler();
  const rng = seeded(`bots-${label}`);
  const human = seeded(`human-${label}`);
  const controller = new GameController(setup, {
    scheduler,
    rng,
    // The same match every run, so a failure can be replayed.
    dealer: seededFairDealer(label),
    tableId: `test-${label}`,
    firstButton: 0,
    pace: () => 0,
    equity: async (hands) => hands.map(() => 1 / hands.length),
  });
  let states = 0;
  controller.subscribe(() => {
    states++;
    check(controller.getState());
  });
  controller.start();
  for (let step = 0; step < 500_000; step++) {
    const state = controller.getState();
    if (state.status === 'match-over') break;
    if (state.prompt) {
      expect(controller.act(autopilot(state, human))).toBeNull();
      continue;
    }
    if (!scheduler.runNext()) throw new Error('Stuck: nothing scheduled and no prompt');
    await Promise.resolve();
  }
  controller.dispose();
  return { states, final: controller.getState() };
}

function invariants(total: number) {
  return (s: DisplayState) => {
    const inPlay = s.seats.reduce((a, x) => a + x.stack + x.bet, 0) + s.pot;
    if (inPlay !== total) throw new Error(`Chips on screen ${inPlay} vs ${total} (hand ${s.handNumber})`);
    for (const seat of s.seats) {
      if (seat.stack < 0 || seat.bet < 0) throw new Error('Negative chips on screen');
      if (!seat.isMe && seat.cards && !(s.street === 'showdown' || s.runout)) {
        throw new Error(`${seat.name}'s cards are showing before a showdown (hand ${s.handNumber})`);
      }
    }
    if (s.prompt && s.toAct !== s.seats.findIndex((x) => x.isMe)) throw new Error('Prompt shown on the wrong turn');
  };
}

describe('game controller', () => {
  it('plays a whole 6-player Sit & Go with you in it: chips add up on screen at every step, cards stay hidden', async () => {
    const setup: MatchSetup = { kind: 'sng', contestants: table(6, true), startingStack: 1500, speed: 'hyper' };
    const { final, states } = await runMatch(setup, 'sng6', invariants(9000));
    expect(states).toBeGreaterThan(100);
    expect(final.status).toBe('match-over');
    expect(final.result!.of).toBe(6);
    expect(final.result!.place).toBeGreaterThanOrEqual(1);
    expect(final.history.length).toBeGreaterThan(0);
    for (const h of final.history) expect(h.reveal?.ok).toBe(true);
  });

  it('runs bots-only tables of every size to a single winner', async () => {
    for (const n of [2, 3, 9]) {
      const setup: MatchSetup = { kind: 'sng', contestants: table(n, false), startingStack: 1000, speed: 'hyper' };
      const { final } = await runMatch(setup, `watch-${n}`, invariants(1000 * n));
      expect(final.status).toBe('match-over');
      expect(final.seats.filter((s) => s.stack > 0)).toHaveLength(1);
    }
  });

  it('plays a heads-up duel to the end', async () => {
    const setup: MatchSetup = { kind: 'duel', contestants: table(2, true), startingStack: 1500, speed: 'turbo' };
    const { final } = await runMatch(setup, 'duel', invariants(3000));
    expect(final.result!.of).toBe(2);
    expect([1, 2]).toContain(final.result!.place);
    expect(final.result!.outcome).toBe(final.result!.place === 1 ? 'win' : 'lose');
  });

  it('folds or checks for you when the shot clock runs out', async () => {
    const scheduler = new ManualScheduler();
    const controller = new GameController(
      { kind: 'duel', contestants: table(2, true), startingStack: 1500, speed: 'normal' },
      { scheduler, rng: seeded('clock'), dealer: seededDealer('clock'), pace: () => 0, shotClock: () => 10 },
    );
    controller.start();
    while (!controller.getState().prompt) scheduler.runNext();
    const prompt = controller.getState().prompt!;
    expect(prompt.deadline).toBe(prompt.startedAt + 10_000);
    const handBefore = controller.getState().handNumber;
    scheduler.runNext(); // the clock fires
    const log = controller.getState().log.map((l) => l.text);
    expect(log.some((t) => t === 'You fold' || t === 'You check')).toBe(true);
    expect(controller.getState().prompt === null || controller.getState().handNumber !== handBefore).toBe(true);
    controller.dispose();
  });

  it('shows win chances during an all-in runout', async () => {
    const scheduler = new ManualScheduler();
    let asked = 0;
    const controller = new GameController(
      { kind: 'duel', contestants: table(2, true), startingStack: 1500, speed: 'normal' },
      {
        scheduler,
        rng: seeded('runout'),
        dealer: seededDealer('runout'),
        pace: () => 0,
        equity: async (hands, board) => {
          asked++;
          return exactEquity(hands, board).equity;
        },
      },
    );
    let sawEquity = false;
    controller.subscribe(() => {
      const s = controller.getState();
      if (s.runout && s.seats.every((x) => x.equity !== null)) {
        sawEquity = true;
        expect(s.seats.reduce((a, x) => a + x.equity!, 0)).toBeCloseTo(1, 9);
      }
    });
    controller.start();
    for (let i = 0; i < 20_000 && !sawEquity && controller.getState().status === 'playing'; i++) {
      if (controller.getState().prompt) {
        controller.act({ type: 'allIn' });
        continue;
      }
      scheduler.runNext();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(asked).toBeGreaterThan(0);
    expect(sawEquity).toBe(true);
    controller.dispose();
  });

  it('rejects a move when it is not your turn', () => {
    const controller = new GameController(
      { kind: 'duel', contestants: table(2, true), startingStack: 1500, speed: 'normal' },
      { scheduler: new ManualScheduler(), pace: () => 0 },
    );
    expect(controller.act({ type: 'call' })).toBe('It is not your turn.');
    controller.dispose();
  });
});
