import { describe, expect, it } from 'vitest';
import {
  Hand,
  ProvablyFairDealer,
  randomInt,
  shuffledDeck,
  type Action,
  type RandomSource,
} from '@poker/engine';
import { AWAY_MS, MatchRunner, Viewer, dealMatchesNotes, type Audience, type Contestant, type DisplayState, type MatchSetup, type TableMsg } from '../src/index';
import { CONTENT, ManualScheduler, seeded } from './support';

if (!CONTENT.ok) throw new Error(CONTENT.problems.join('\n'));
const bots = CONTENT.content.bots;

/** A table of people (named P0, P1, ...) and bots. */
function table(people: number, botCount: number): Contestant[] {
  const out: Contestant[] = [];
  for (let i = 0; i < people; i++) out.push({ profile: null, name: `P${i}` });
  for (let i = 0; i < botCount; i++) out.push({ profile: bots[i % bots.length]!, name: bots[i % bots.length]!.name });
  return out;
}

function autopilot(state: DisplayState, rng: RandomSource): Action {
  const legal = state.prompt!.legal;
  const me = state.seats.find((s) => s.isMe)!;
  const roll = randomInt(rng, 100);
  if (legal.canBetOrRaise && roll < 12) return { type: 'raise', to: legal.minTo };
  if (legal.canBetOrRaise && roll < 16) return { type: 'allIn' };
  if (legal.canCheck) return { type: 'check' };
  if (legal.toCall <= me.stack * 0.3 || roll < 35) return { type: 'call' };
  return { type: 'fold' };
}

/** Everything one screen is allowed to see, checked after every message. */
function firewall(viewer: Viewer, total: number) {
  return () => {
    const s = viewer.getState();
    const inPlay = s.seats.reduce((a, x) => a + x.stack + x.bet, 0) + s.pot;
    if (inPlay !== total) throw new Error(`Chips on screen ${inPlay} vs ${total}`);
    for (const seat of s.seats) {
      if (!seat.isMe && seat.cards && !(s.street === 'showdown' || s.runout)) {
        throw new Error(`${seat.name}'s cards are on someone else's screen before a showdown`);
      }
    }
    if (s.prompt && s.toAct !== s.seats.findIndex((x) => x.isMe)) throw new Error('Buttons shown on the wrong turn');
  };
}

interface Online {
  runner: MatchRunner;
  viewers: Viewer[];
  scheduler: ManualScheduler;
  log: { to: Audience; msg: TableMsg }[];
}

function online(setup: MatchSetup, label: string, away: Set<number> = new Set()): Online {
  const scheduler = new ManualScheduler();
  const people = setup.contestants.flatMap((c, i) => (c.profile === null ? [i] : []));
  const viewers = people.map((seat) => new Viewer(setup.contestants, setup.startingStack, seat, { scheduler }));
  const log: Online['log'] = [];
  const runner = new MatchRunner(
    setup,
    { scheduler, rng: seeded(`bots-${label}`), dealer: new ProvablyFairDealer(), pace: () => 0, shotClock: () => 30, reveal: 'end', isAway: (s) => away.has(s) },
    (to, msg) => {
      log.push({ to, msg });
      people.forEach((seat, i) => {
        if (to === 'all' || to === seat) viewers[i]!.receive(msg);
      });
    },
  );
  return { runner, viewers, scheduler, log };
}

async function playOut(o: Online, label: string): Promise<void> {
  const rngs = o.viewers.map((_, i) => seeded(`person-${label}-${i}`));
  o.runner.start();
  for (let step = 0; step < 800_000 && !o.runner.isOver; step++) {
    const turn = o.viewers.findIndex((v) => v.getState().prompt);
    if (turn >= 0) {
      const v = o.viewers[turn]!;
      const seat = v.getState().seats.findIndex((x) => x.isMe);
      expect(o.runner.act(seat, autopilot(v.getState(), rngs[turn]!))).toBeNull();
      continue;
    }
    if (!o.scheduler.runNext()) throw new Error('Stuck: nothing scheduled and nobody to act');
    await Promise.resolve();
  }
}

describe('an online table with several people', () => {
  it('keeps every person’s cards off everyone else’s screen, and every screen verifies every deal at the end', async () => {
    const setup: MatchSetup = { kind: 'online', contestants: table(3, 2), startingStack: 1000, speed: 'hyper' };
    const o = online(setup, 'three');
    o.viewers.forEach((v) => v.subscribe(firewall(v, 5000)));
    await playOut(o, 'three');
    expect(o.runner.isOver).toBe(true);

    // Private messages go to one seat only, and only cards and turns are private.
    for (const { to, msg } of o.log) {
      if (msg.t === 'cards' || msg.t === 'prompt') expect(to).not.toBe('all');
      else expect(to).toBe('all');
    }
    // Seeds stay sealed until the match is over.
    const firstReveal = o.log.findIndex((l) => l.msg.t === 'reveal');
    const over = o.log.findIndex((l) => l.msg.t === 'over');
    expect(firstReveal).toBeGreaterThan(0);
    expect(firstReveal).toBe(over - 1);

    for (const v of o.viewers) {
      const s = v.getState();
      expect(s.status).toBe('match-over');
      expect(s.history.length).toBeGreaterThan(3);
      for (const h of s.history) {
        expect(h.reveal?.ok).toBe(true);
        expect(h.reveal!.checks.length).toBeGreaterThanOrEqual(2);
      }
      // Everyone agrees on the finishing order, and every seat has a place.
      expect(s.standings.map((x) => x.place)).toEqual([1, 2, 3, 4, 5]);
      expect(s.standings).toEqual(o.viewers[0]!.getState().standings);
      // Each person's own result matches the shared standings.
      const me = s.seats.findIndex((x) => x.isMe);
      expect(s.result?.place).toBe(s.standings.find((x) => x.seat === me)!.place);
    }
  });

  it('plays a people-only table heads-up and 6-handed', async () => {
    for (const n of [2, 6]) {
      const setup: MatchSetup = { kind: 'online', contestants: table(n, 0), startingStack: 500, speed: 'hyper' };
      const o = online(setup, `people-${n}`);
      o.viewers.forEach((v) => v.subscribe(firewall(v, 500 * n)));
      await playOut(o, `people-${n}`);
      expect(o.runner.isOver).toBe(true);
      for (const v of o.viewers) expect(v.getState().history.every((h) => h.reveal?.ok)).toBe(true);
    }
  });

  it('acts for a player who has dropped their connection, quickly', () => {
    const setup: MatchSetup = { kind: 'online', contestants: table(2, 0), startingStack: 1000, speed: 'normal' };
    const o = online(setup, 'away', new Set([0, 1]));
    o.runner.start();
    let prompts = 0;
    for (let i = 0; i < 200 && prompts < 3; i++) {
      const p = o.log.filter((l) => l.msg.t === 'prompt');
      if (p.length > prompts) {
        prompts = p.length;
        const last = p[p.length - 1]!.msg as Extract<TableMsg, { t: 'prompt' }>;
        expect(last.ms).toBe(AWAY_MS);
      }
      o.scheduler.runNext();
    }
    expect(prompts).toBeGreaterThanOrEqual(3);
    o.runner.dispose();
  });

  it('only takes a move from the player whose turn it is', () => {
    const setup: MatchSetup = { kind: 'online', contestants: table(2, 0), startingStack: 1000, speed: 'normal' };
    const o = online(setup, 'turns');
    o.runner.start();
    while (!o.viewers.some((v) => v.getState().prompt)) o.scheduler.runNext();
    const waiting = o.viewers.findIndex((v) => !v.getState().prompt);
    const waitingSeat = o.viewers[waiting]!.getState().seats.findIndex((x) => x.isMe);
    expect(o.runner.act(waitingSeat, { type: 'call' })).toBe('It is not your turn.');
    o.runner.dispose();
  });
});

describe('a screen checking a reveal for itself', () => {
  function revealFrom(o: Online) {
    return o.log.find((l) => l.msg.t === 'reveal')!.msg as Extract<TableMsg, { t: 'reveal' }>;
  }

  async function finished(label: string) {
    const setup: MatchSetup = { kind: 'online', contestants: table(2, 1), startingStack: 400, speed: 'hyper' };
    const o = online(setup, label);
    await playOut(o, label);
    return { setup, o, reveal: revealFrom(o) };
  }

  it('catches a dealer that swaps a card after the hand', async () => {
    const { setup, o, reveal } = await finished('tamper-card');
    const h = reveal.hands[0]!;
    const fresh = new Viewer(setup.contestants, setup.startingStack, 0);
    // Replay what seat 0 saw, then hand it a doctored deck.
    for (const { to, msg } of o.log) if ((to === 'all' || to === 0) && msg.t !== 'reveal') fresh.receive(msg);
    const doctored = h.dealt.slice();
    [doctored[0], doctored[1]] = [doctored[1]!, doctored[0]!];
    fresh.receive({ t: 'reveal', hands: [{ ...h, dealt: doctored }] });
    expect(fresh.getState().history.find((x) => x.handId === h.handId)!.reveal!.ok).toBe(false);
  });

  it('catches a dealer whose revealed seed does not match the fingerprint it showed', async () => {
    const { setup, o, reveal } = await finished('tamper-seed');
    const h = reveal.hands[0]!;
    const fresh = new Viewer(setup.contestants, setup.startingStack, 1);
    for (const { to, msg } of o.log) if ((to === 'all' || to === 1) && msg.t !== 'reveal') fresh.receive(msg);
    const other = new ProvablyFairDealer().deal(h.handId).fairness!;
    fresh.receive({ t: 'reveal', hands: [{ ...h, fairness: { ...other, handId: h.handId } }] });
    expect(fresh.getState().history.find((x) => x.handId === h.handId)!.reveal!.ok).toBe(false);
  });

  it('fails a hand that left out a seed the dealer confirmed, and says so when a seed was never confirmed', async () => {
    const { setup, o, reveal } = await finished('my-seed');
    const h = reveal.hands[0]!;
    const commitment = h.fairness.commitment;
    // The same honest reveal each time; only what this device remembers sending changes.
    const replayWith = (mine: { seed: string; confirmed: boolean } | null) => {
      const v = new Viewer(setup.contestants, setup.startingStack, 0, { mySeedFor: (c) => (c === commitment ? mine : null) });
      for (const { to, msg } of o.log) if ((to === 'all' || to === 0) && msg.t !== 'reveal') v.receive(msg);
      v.receive({ t: 'reveal', hands: [h] });
      return v.getState().history.find((x) => x.handId === h.handId)!.reveal!;
    };
    const used = h.fairness.clientSeeds[0]!;
    const missing = 'ab'.repeat(16);

    // Confirmed and used: a pass.
    const good = replayWith({ seed: used, confirmed: true });
    expect(good.checks.find((c) => c.label.includes('seed went into'))?.ok).toBe(true);
    expect(good.ok).toBe(true);

    // Confirmed but left out: a fail, whatever the rest says.
    const dropped = replayWith({ seed: missing, confirmed: true });
    expect(dropped.checks.find((c) => c.label.includes('seed went into'))?.ok).toBe(false);
    expect(dropped.ok).toBe(false);

    // Sent but never confirmed, and not used: shown as a note, not hidden and not a fail.
    const unconfirmed = replayWith({ seed: missing, confirmed: false });
    const note = unconfirmed.checks.find((c) => c.note);
    expect(note?.label).toMatch(/didn't confirm/);
    expect(unconfirmed.checks.some((c) => c.label.includes('seed went into'))).toBe(false);
    expect(unconfirmed.ok).toBe(true);

    // Sent, never confirmed, but used anyway: a pass.
    const late = replayWith({ seed: used, confirmed: false });
    expect(late.checks.find((c) => c.label.includes('seed went into'))?.ok).toBe(true);
  });

  it('seats a friend mid-game: they post a big blind to join, play to the end, and everyone agrees on the places', async () => {
    const setup: MatchSetup = { kind: 'online', contestants: table(2, 1), startingStack: 600, speed: 'hyper' };
    const scheduler = new ManualScheduler();
    const seats = [0, 1];
    const viewers = seats.map((seat) => new Viewer(setup.contestants, setup.startingStack, seat, { scheduler }));
    const log: { to: Audience; msg: TableMsg }[] = [];
    const runner = new MatchRunner(
      setup,
      { scheduler, rng: seeded('bots-late'), dealer: new ProvablyFairDealer(), pace: () => 0, shotClock: () => 30, reveal: 'end' },
      (to, msg) => {
        log.push({ to, msg });
        seats.forEach((seat, i) => {
          if (to === 'all' || to === seat) viewers[i]!.receive(msg);
        });
      },
    );
    const rngs = [seeded('late-0'), seeded('late-1'), seeded('late-2')];
    const step = async () => {
      const turn = viewers.findIndex((v) => v.getState().prompt);
      if (turn >= 0) {
        expect(runner.act(seats[turn]!, autopilot(viewers[turn]!.getState(), rngs[turn]!))).toBeNull();
        return;
      }
      if (!scheduler.runNext()) throw new Error('Stuck');
      await Promise.resolve();
    };

    runner.start();
    for (let i = 0; i < 100_000 && viewers[0]!.getState().handNumber < 3; i++) await step();
    expect(runner.isOver).toBe(false);

    // A friend arrives. They catch up the way a reconnecting player does, then watch live.
    const late = runner.seat({ profile: null, name: 'Late' })!;
    expect(late).toBe(3);
    expect(runner.seatCount).toBe(4);
    const lateViewer = new Viewer(setup.contestants, setup.startingStack, late, { scheduler });
    lateViewer.replay(log.filter((e) => e.to === 'all' || e.to === late).map((e) => e.msg));
    seats.push(late);
    viewers.push(lateViewer);
    expect(lateViewer.getState().seats[late]).toMatchObject({ isMe: true, joining: true, stack: 600 });
    expect(viewers[0]!.getState().seats).toHaveLength(4);

    for (let i = 0; i < 800_000 && !runner.isOver; i++) await step();
    expect(runner.isOver).toBe(true);

    // Their first hand: a big blind, as a post or as the big blind itself.
    const firstHand = log.findIndex((e) => e.msg.t === 'hand' && e.msg.tableSeats.includes(late));
    const hand = log[firstHand]!.msg as Extract<TableMsg, { t: 'hand' }>;
    const blinds = log.slice(firstHand).flatMap((e) => (e.msg.t === 'event' && e.msg.e.type === 'blind' ? [e.msg.e] : [])).slice(0, 3);
    const theirs = blinds.find((b) => b.seat === hand.tableSeats.indexOf(late));
    expect(theirs?.blind === 'post' || theirs?.blind === 'big').toBe(true);
    // Only one post, ever.
    expect(log.filter((e) => e.msg.t === 'event' && e.msg.e.type === 'blind' && e.msg.e.blind === 'post')).toHaveLength(theirs?.blind === 'post' ? 1 : 0);

    // Four places, the same on every screen, and every deal checks out on the newcomer's screen too.
    for (const v of viewers) {
      const state = v.getState();
      expect(state.standings.map((x) => x.place).sort()).toEqual([1, 2, 3, 4]);
      expect(state.standings).toEqual(viewers[0]!.getState().standings);
      expect(state.history.every((h) => h.reveal?.ok)).toBe(true);
      if (state.result) expect(state.result.of).toBe(4);
    }
    expect(lateViewer.getState().result?.place).toBe(lateViewer.getState().standings.find((x) => x.seat === late)!.place);
  });

  it('knows exactly where each player’s cards and the board come off the deck', () => {
    const rng = seeded('deal-order');
    for (let n = 2; n <= 9; n++) {
      for (let button = 0; button < n; button++) {
        const hand = new Hand({
          handId: `order-${n}-${button}`,
          players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, stack: 100 })),
          button,
          smallBlind: 1,
          bigBlind: 2,
          deck: shuffledDeck(rng),
        });
        for (let i = 0; i < 500 && !hand.isComplete; i++) {
          const legal = hand.legalActions()!;
          hand.act(hand.seatToAct!, legal.canCheck ? { type: 'check' } : { type: 'call' });
        }
        const dealt = hand.dealtCards();
        const board = hand.publicView().board;
        expect(board).toHaveLength(5);
        for (let seat = 0; seat < n; seat++) {
          const myCards = hand.seatView(seat).holeCards;
          expect(dealMatchesNotes(dealt, { players: n, button, mySeat: seat, myCards, board })).toBe(true);
          expect(dealMatchesNotes(dealt, { players: n, button, mySeat: seat, myCards: [myCards[1]!, myCards[0]!], board })).toBe(false);
        }
      }
    }
  });
});
