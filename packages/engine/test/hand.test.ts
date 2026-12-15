import { describe, expect, it } from 'vitest';
import { Hand, IllegalActionError, freshDeck, type HandEvent } from '../src/index';
import { checkDown, makeHand, play, stackedDeck } from './helpers';

const eventsOf = <T extends HandEvent['type']>(hand: Hand, type: T) =>
  hand.publicView().events.filter((e): e is Extract<HandEvent, { type: T }> => e.type === type);

describe('blinds and the order of action', () => {
  it('heads-up: the button posts the small blind, acts first preflop and last after the flop', () => {
    const hand = makeHand({ stacks: [1000, 1000], button: 0 });
    expect(hand.smallBlindSeat).toBe(0);
    expect(hand.bigBlindSeat).toBe(1);
    expect(hand.seatToAct).toBe(0);
    expect(hand.legalActions()!.toCall).toBe(50);
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'check' }],
    ]);
    expect(hand.currentPhase).toBe('flop');
    expect(hand.seatToAct).toBe(1);
    play(hand, [
      [1, { type: 'check' }],
      [0, { type: 'check' }],
    ]);
    expect(hand.currentPhase).toBe('turn');
    expect(hand.seatToAct).toBe(1);
  });

  it('three-handed: the blinds sit left of the button and the button acts first preflop', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000], button: 0 });
    expect([hand.smallBlindSeat, hand.bigBlindSeat]).toEqual([1, 2]);
    expect(hand.seatToAct).toBe(0);
  });

  it('four-handed: under the gun acts first preflop, the small blind first after the flop', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000, 1000], button: 2 });
    expect([hand.smallBlindSeat, hand.bigBlindSeat]).toEqual([3, 0]);
    expect(hand.seatToAct).toBe(1);
    play(hand, [
      [1, { type: 'call' }],
      [2, { type: 'call' }],
      [3, { type: 'call' }],
      [0, { type: 'check' }],
    ]);
    expect(hand.seatToAct).toBe(3);
  });

  it('gives the big blind the option when everyone limps', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000] });
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'call' }],
    ]);
    expect(hand.currentPhase).toBe('preflop');
    const legal = hand.legalActions()!;
    expect(legal).toMatchObject({ seat: 2, canCheck: true, canBetOrRaise: true, minTo: 200 });
  });

  it('records each blind and the deal in the event log', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000] });
    expect(eventsOf(hand, 'blind')).toEqual([
      { type: 'blind', seat: 1, blind: 'small', amount: 50, allIn: false },
      { type: 'blind', seat: 2, blind: 'big', amount: 100, allIn: false },
    ]);
    expect(eventsOf(hand, 'hole-cards-dealt')).toHaveLength(1);
  });
});

describe('bet sizing', () => {
  it('requires a raise to be at least the size of the last full raise', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000] });
    play(hand, [[0, { type: 'raise', to: 300 }]]); // a raise of 200
    expect(hand.legalActions()).toMatchObject({ seat: 1, toCall: 250, minTo: 500, maxTo: 1000 });
    expect(() => hand.act(1, { type: 'raise', to: 400 })).toThrow(IllegalActionError);
    play(hand, [[1, { type: 'raise', to: 500 }]]);
    expect(hand.legalActions()).toMatchObject({ seat: 2, minTo: 700 });
  });

  it('makes the minimum opening bet after the flop one big blind', () => {
    const hand = makeHand({ stacks: [1000, 1000] });
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'check' }],
    ]);
    expect(hand.legalActions()).toMatchObject({ aggressiveVerb: 'bet', minTo: 100, canCheck: true });
    play(hand, [[1, { type: 'bet', to: 250 }]]);
    expect(eventsOf(hand, 'action').at(-1)).toMatchObject({ action: 'bet', amount: 250, to: 250, fullRaise: true });
    expect(hand.legalActions()).toMatchObject({ aggressiveVerb: 'raise', minTo: 500 });
  });

  it('always allows all-in for less than a full raise', () => {
    const hand = makeHand({ stacks: [1000, 1000, 380] });
    play(hand, [[0, { type: 'raise', to: 300 }]]);
    play(hand, [[1, { type: 'fold' }]]);
    // Big blind has 380 in total: a raise to 380 is short of the 500 minimum but legal as an all-in.
    expect(hand.legalActions()).toMatchObject({ seat: 2, minTo: 380, maxTo: 380 });
    expect(() => hand.act(2, { type: 'raise', to: 350 })).toThrow(IllegalActionError);
    hand.act(2, { type: 'allIn' });
    expect(eventsOf(hand, 'action').at(-1)).toMatchObject({ action: 'raise', to: 380, allIn: true, fullRaise: false });
  });
});

describe('short all-ins and reopening the betting', () => {
  it('does not let players who already acted re-raise after a short all-in', () => {
    // Seats: 0 = button, 1 = small blind (250 chips), 2 = big blind.
    const hand = makeHand({ stacks: [1000, 250, 1000] });
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'call' }],
      [2, { type: 'check' }],
      // Flop
      [1, { type: 'check' }],
      [2, { type: 'bet', to: 100 }],
      [0, { type: 'call' }],
      [1, { type: 'allIn' }], // 150 total: only 50 more than the bet, short of a full raise
    ]);
    expect(eventsOf(hand, 'action').at(-1)).toMatchObject({ seat: 1, action: 'raise', to: 150, fullRaise: false });
    expect(hand.legalActions()).toMatchObject({ seat: 2, toCall: 50, canBetOrRaise: false });
    expect(() => hand.act(2, { type: 'raise', to: 300 })).toThrow(IllegalActionError);
    play(hand, [[2, { type: 'call' }]]);
    expect(hand.legalActions()).toMatchObject({ seat: 0, toCall: 50, canBetOrRaise: false });
    play(hand, [[0, { type: 'call' }]]);
    expect(hand.currentPhase).toBe('turn');
  });

  it('reopens the betting when several short all-ins add up to a full raise', () => {
    // 0 = button, 1 = small blind, 2 = big blind (250), 3 = under the gun (310).
    const hand = makeHand({ stacks: [1000, 1000, 250, 310] });
    play(hand, [
      [3, { type: 'call' }],
      [0, { type: 'call' }],
      [1, { type: 'call' }],
      [2, { type: 'check' }],
      // Flop: small blind first.
      [1, { type: 'bet', to: 100 }],
      [2, { type: 'allIn' }], // to 150: +50, short
      [3, { type: 'allIn' }], // to 210: +60, short
    ]);
    // Seat 0 hasn't acted yet, so it can raise regardless.
    expect(hand.legalActions()).toMatchObject({ seat: 0, canBetOrRaise: true, minTo: 310 });
    play(hand, [[0, { type: 'call' }]]);
    // Seat 1 bet 100 and now faces 210: an extra 110, at least the full 100 bet, so it may raise.
    expect(hand.legalActions()).toMatchObject({ seat: 1, toCall: 110, canBetOrRaise: true, minTo: 310 });
  });
});

describe('pots', () => {
  it('builds a main pot, a side pot, and returns the uncalled excess', () => {
    // 0 = button (1000), 1 = small blind (100), 2 = big blind (300).
    const hand = makeHand({
      stacks: [1000, 100, 300],
      hole: ['7h2d', 'AsAh', 'KsKh'],
      board: '3c 4d 8h 9s Jc',
    });
    play(hand, [
      [0, { type: 'allIn' }],
      [1, { type: 'call' }],
      [2, { type: 'call' }],
    ]);
    expect(hand.isComplete).toBe(true);
    expect(hand.handResult!.stacks).toEqual([700, 300, 400]);
    expect(eventsOf(hand, 'uncalled-returned')).toEqual([{ type: 'uncalled-returned', seat: 0, amount: 700 }]);
    expect(eventsOf(hand, 'pot-awarded').map((e) => [e.amount, e.eligible, e.winners])).toEqual([
      [300, [0, 1, 2], [1]],
      [400, [0, 2], [2]],
    ]);
  });

  it('splits a tied pot and gives the odd chip to the first winner left of the button', () => {
    const hand = makeHand({
      stacks: [1000, 1000, 1000],
      smallBlind: 25,
      bigBlind: 50,
      board: 'As Ks Qs Js Ts', // the board plays for everyone
    });
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'fold' }],
      [2, { type: 'check' }],
    ]);
    checkDown(hand);
    const award = eventsOf(hand, 'pot-awarded')[0]!;
    expect(award).toMatchObject({ amount: 125, winners: [2, 0], shares: [63, 62], byShowdown: true });
    expect(award.description).toBe('Royal flush');
    expect(hand.handResult!.stacks).toEqual([1012, 975, 1013]);
  });

  it('returns an uncalled raise when everyone folds', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000] });
    play(hand, [
      [0, { type: 'raise', to: 300 }],
      [1, { type: 'fold' }],
      [2, { type: 'fold' }],
    ]);
    expect(eventsOf(hand, 'uncalled-returned')).toEqual([{ type: 'uncalled-returned', seat: 0, amount: 200 }]);
    expect(hand.handResult).toMatchObject({ net: [150, -50, -100], wentToShowdown: false });
  });

  it('gives the big blind the small blind when everyone folds to it', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000] });
    play(hand, [
      [0, { type: 'fold' }],
      [1, { type: 'fold' }],
    ]);
    expect(hand.handResult!.net).toEqual([0, -50, 50]);
    expect(hand.publicView().players.every((p) => p.holeCards === null)).toBe(true);
  });

  it('makes callers pay the full big blind even when the big blind is all-in for less', () => {
    const hand = makeHand({ stacks: [1000, 1000, 60] });
    expect(eventsOf(hand, 'blind')[1]).toMatchObject({ seat: 2, amount: 60, allIn: true });
    expect(hand.legalActions()).toMatchObject({ seat: 0, toCall: 100 });
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'call' }],
    ]);
    expect(hand.currentPhase).toBe('flop'); // the two players with chips keep betting
    checkDown(hand);
    expect(eventsOf(hand, 'pot-awarded').map((e) => [e.amount, e.eligible])).toEqual([
      [180, [0, 1, 2]],
      [80, [0, 1]],
    ]);
  });
});

describe('all-in situations', () => {
  it('runs the board out immediately when both blinds are all-in', () => {
    const hand = makeHand({ stacks: [40, 70], hole: ['AsAh', 'KsKh'], board: '2c 3d 8h 9s Jc' });
    expect(hand.isComplete).toBe(true);
    const types = hand.publicView().events.map((e) => e.type);
    expect(types.indexOf('all-in-runout')).toBeLessThan(types.indexOf('street'));
    expect(eventsOf(hand, 'street').map((e) => e.street)).toEqual(['flop', 'turn', 'river']);
    expect(eventsOf(hand, 'uncalled-returned')).toEqual([{ type: 'uncalled-returned', seat: 1, amount: 30 }]);
    expect(hand.handResult!.stacks).toEqual([80, 30]);
  });

  it('does not make the big blind act when the only opponent is all-in for less', () => {
    const hand = makeHand({ stacks: [80, 1000] }); // the button/small blind has 80
    expect(hand.legalActions()).toMatchObject({ seat: 0, toCall: 30, callIsAllIn: true, canBetOrRaise: false });
    play(hand, [[0, { type: 'call' }]]);
    expect(hand.isComplete).toBe(true);
    expect(eventsOf(hand, 'uncalled-returned')).toEqual([{ type: 'uncalled-returned', seat: 1, amount: 20 }]);
  });

  it('lets a covered player only call or fold when everyone else is all-in', () => {
    const hand = makeHand({ stacks: [1000, 300, 1000] });
    play(hand, [
      [0, { type: 'fold' }],
      [1, { type: 'allIn' }],
    ]);
    expect(hand.legalActions()).toMatchObject({ seat: 2, toCall: 200, canBetOrRaise: false });
  });

  it('turns the live hands face up before the runout', () => {
    const hand = makeHand({ stacks: [500, 500, 500], hole: ['AsAh', 'KsKh', 'QsQh'] });
    play(hand, [
      [0, { type: 'allIn' }],
      [1, { type: 'fold' }],
      [2, { type: 'call' }],
    ]);
    const runout = eventsOf(hand, 'all-in-runout')[0]!;
    expect(runout.hands.map((h) => h.seat)).toEqual([0, 2]);
    expect(hand.publicView().players.map((p) => p.holeCards !== null)).toEqual([true, false, true]);
  });
});

describe('the information firewall', () => {
  it('shows nobody the hole cards in the public view while the hand is live', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000], hole: ['AsAh', 'KsKh', 'QsQh'] });
    expect(hand.publicView().players.every((p) => p.holeCards === null)).toBe(true);
    const mine = hand.seatView(1);
    expect(mine.holeCards).toHaveLength(2);
    expect(mine.players.every((p) => p.holeCards === null)).toBe(true);
    expect(mine.legal).toBeNull(); // not seat 1's turn
    expect(hand.seatView(0).legal).not.toBeNull();
  });

  it("never reveals a folded player's cards, even at showdown", () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000], hole: ['AsAh', 'KsKh', 'QsQh'] });
    play(hand, [
      [0, { type: 'fold' }],
      [1, { type: 'call' }],
      [2, { type: 'check' }],
    ]);
    checkDown(hand);
    const view = hand.publicView();
    expect(view.players[0]!.holeCards).toBeNull();
    expect(view.players[1]!.holeCards).not.toBeNull();
    expect(eventsOf(hand, 'showdown')[0]!.hands.map((h) => h.seat)).toEqual([1, 2]);
    expect(JSON.stringify(view.events)).not.toMatch(/"seat":0,"cards"/);
  });

  it('only gives out the dealt cards once the hand is over, in deck order', () => {
    const deck = stackedDeck({ button: 0, hole: ['', '', ''] });
    const hand = makeHand({ stacks: [1000, 1000, 1000], deck });
    expect(() => hand.dealtCards()).toThrow();
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'call' }],
      [2, { type: 'check' }],
    ]);
    checkDown(hand);
    expect(hand.dealtCards()).toEqual(deck.slice(0, 6 + 3 + 5));
  });
});

describe('refusing illegal moves', () => {
  it('rejects acting out of turn, checking a bet, calling nothing, over-betting and acting after the end', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000] });
    expect(() => hand.act(1, { type: 'call' })).toThrow(IllegalActionError);
    expect(() => hand.act(0, { type: 'check' })).toThrow(IllegalActionError);
    expect(() => hand.act(0, { type: 'raise', to: 5000 })).toThrow(IllegalActionError);
    expect(() => hand.act(0, { type: 'raise', to: 150.5 })).toThrow(IllegalActionError);
    play(hand, [
      [0, { type: 'call' }],
      [1, { type: 'call' }],
    ]);
    expect(() => hand.act(2, { type: 'call' })).toThrow(IllegalActionError);
    play(hand, [
      [2, { type: 'raise', to: 300 }],
      [0, { type: 'fold' }],
      [1, { type: 'fold' }],
    ]);
    expect(hand.isComplete).toBe(true);
    expect(() => hand.act(2, { type: 'check' })).toThrow(IllegalActionError);
  });

  it('rejects broken setups', () => {
    const base = { handId: 'h', button: 0, smallBlind: 50, bigBlind: 100, deck: freshDeck() };
    expect(() => new Hand({ ...base, players: [{ id: 'a', stack: 100 }] })).toThrow(RangeError);
    expect(() => new Hand({ ...base, players: [{ id: 'a', stack: 100 }, { id: 'a', stack: 100 }] })).toThrow(RangeError);
    expect(() => new Hand({ ...base, players: [{ id: 'a', stack: 0 }, { id: 'b', stack: 100 }] })).toThrow(RangeError);
    expect(() => new Hand({ ...base, deck: freshDeck().slice(1), players: [{ id: 'a', stack: 100 }, { id: 'b', stack: 100 }] })).toThrow(RangeError);
    expect(() => new Hand({ ...base, smallBlind: 200, players: [{ id: 'a', stack: 100 }, { id: 'b', stack: 100 }] })).toThrow(RangeError);
  });
});

describe('posting a big blind to join', () => {
  it('a newcomer posts a live big blind, and gets to check when nobody raises', () => {
    // Button seat 0, small blind 1, big blind 2; seat 3 has just sat down.
    const hand = makeHand({ stacks: [1000, 1000, 1000, 1000], posts: [3] });
    const blinds = hand.publicView().events.filter((e) => e.type === 'blind');
    expect(blinds.map((e) => e.type === 'blind' && [e.seat, e.blind, e.amount])).toEqual([
      [1, 'small', 50],
      [2, 'big', 100],
      [3, 'post', 100],
    ]);
    // First to act preflop is still the seat after the big blind: the newcomer, who can check.
    expect(hand.seatToAct).toBe(3);
    expect(hand.legalActions()).toMatchObject({ canCheck: true, toCall: 0 });
    play(hand, [
      [3, { type: 'check' }],
      [0, { type: 'call' }],
      [1, { type: 'call' }],
      [2, { type: 'check' }],
    ]);
    expect(hand.publicView().phase).toBe('flop');
    expect(hand.publicView().pot).toBe(400);
  });

  it('a newcomer whose post has been raised has to call the raise', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000, 1000, 1000], posts: [4] });
    play(hand, [
      [3, { type: 'raise', to: 300 }],
      [4, { type: 'call' }],
    ]);
    const view = hand.publicView();
    expect(view.players[4]!.committedStreet).toBe(300);
    expect(view.players[4]!.stack).toBe(700);
  });

  it('in the small blind seat, a newcomer posts a full big blind instead', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000], posts: [1] });
    const blinds = hand.publicView().events.flatMap((e) => (e.type === 'blind' ? [[e.seat, e.blind, e.amount]] : []));
    expect(blinds).toEqual([
      [1, 'post', 100],
      [2, 'big', 100],
    ]);
  });

  it('in the big blind seat, the big blind is the post', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000], posts: [2] });
    const blinds = hand.publicView().events.flatMap((e) => (e.type === 'blind' ? [[e.seat, e.blind, e.amount]] : []));
    expect(blinds).toEqual([
      [1, 'small', 50],
      [2, 'big', 100],
    ]);
  });

  it('a newcomer with less than a big blind posts it all', () => {
    const hand = makeHand({ stacks: [1000, 1000, 1000, 60], posts: [3] });
    const post = hand.publicView().events.find((e) => e.type === 'blind' && e.blind === 'post');
    expect(post).toMatchObject({ seat: 3, amount: 60, allIn: true });
  });

  it('turns away posts for seats that are not at the table', () => {
    expect(() => makeHand({ stacks: [1000, 1000], posts: [2] })).toThrow(RangeError);
  });
});

