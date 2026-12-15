import { describe, expect, it } from 'vitest';
import {
  BOT_STYLES,
  CryptoDealer,
  ProvablyFairDealer,
  Table,
  simpleBotAction,
  verifyDeal,
  type Dealer,
} from '../src/index';
import { seededSource } from './helpers';

const seats = (stacks: number[]) => stacks.map((stack, i) => ({ id: `p${i}`, name: `Player ${i}`, stack }));

function finishWithChecks(table: Table): void {
  const hand = table.currentHand!;
  let guard = 0;
  while (!hand.isComplete) {
    const legal = hand.legalActions()!;
    hand.act(legal.seat, legal.canCheck ? { type: 'check' } : { type: 'fold' });
    if (++guard > 50) throw new Error('stuck');
  }
  table.collect();
}

describe('table', () => {
  it('moves the button to the next seat with chips, skipping busted players', () => {
    const table = new Table({
      id: 't',
      seats: seats([1000, 0, 1000, 1000]),
      levels: [{ smallBlind: 50, bigBlind: 100 }],
      dealer: new CryptoDealer(),
      firstButton: 0,
    });
    table.startHand();
    expect(table.button).toBe(0);
    expect(table.handSeats).toEqual([0, 2, 3]); // seat 1 is out
    finishWithChecks(table);
    table.startHand();
    expect(table.button).toBe(2);
    finishWithChecks(table);
    table.startHand();
    expect(table.button).toBe(3);
    finishWithChecks(table);
    table.startHand();
    expect(table.button).toBe(0);
  });

  it('draws the first button fairly from the seats with chips', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 60; i++) {
      const table = new Table({
        id: 't',
        seats: seats([1000, 0, 1000]),
        levels: [{ smallBlind: 5, bigBlind: 10 }],
        dealer: new CryptoDealer(),
      });
      table.startHand();
      seen.add(table.button!);
    }
    expect([...seen].sort()).toEqual([0, 2]);
  });

  it('raises the blinds on schedule', () => {
    const table = new Table({
      id: 't',
      seats: seats([100000, 100000]),
      levels: [
        { smallBlind: 10, bigBlind: 20, hands: 2 },
        { smallBlind: 20, bigBlind: 40, hands: 2 },
        { smallBlind: 50, bigBlind: 100 },
      ],
      dealer: new CryptoDealer(),
      firstButton: 0,
    });
    const blinds: number[] = [];
    for (let i = 0; i < 6; i++) {
      const hand = table.startHand();
      blinds.push(hand.bigBlind);
      finishWithChecks(table);
    }
    expect(blinds).toEqual([20, 20, 40, 40, 100, 100]);
  });

  it('refuses to deal a new hand while one is in progress', () => {
    const table = new Table({
      id: 't',
      seats: seats([1000, 1000]),
      levels: [{ smallBlind: 5, bigBlind: 10 }],
      dealer: new CryptoDealer(),
    });
    table.startHand();
    expect(() => table.startHand()).toThrow();
  });

  it('plays a whole sit & go between bots: chips conserved every hand, one winner, every deal verifiable', () => {
    const rng = seededSource('sit-and-go');
    const styles = Object.values(BOT_STYLES);
    const dealer: Dealer = new ProvablyFairDealer();
    const table = new Table({
      id: 'sng',
      seats: seats([1500, 1500, 1500, 1500, 1500, 1500]),
      levels: [
        { smallBlind: 10, bigBlind: 20, hands: 10 },
        { smallBlind: 20, bigBlind: 40, hands: 10 },
        { smallBlind: 50, bigBlind: 100, hands: 10 },
        { smallBlind: 100, bigBlind: 200, hands: 10 },
        { smallBlind: 200, bigBlind: 400, hands: 10 },
        { smallBlind: 500, bigBlind: 1000 },
      ],
      dealer,
      firstButton: 0,
    });
    const total = 9000;
    while (!table.isOver) {
      const hand = table.startHand();
      while (!hand.isComplete) {
        const seat = hand.seatToAct!;
        const style = styles[table.tableSeat(seat) % styles.length]!;
        hand.act(seat, simpleBotAction(hand.seatView(seat), rng, style));
      }
      table.collect();
      expect(table.seats.reduce((s, x) => s + x.stack, 0)).toBe(total);
      expect(verifyDeal(table.currentFairness!, hand.dealtCards())).toEqual({ ok: true });
      if (table.handsPlayed > 2000) throw new Error('Sit & go never finished');
    }
    const winners = table.seats.filter((s) => s.stack > 0);
    expect(winners).toHaveLength(1);
    expect(winners[0]!.stack).toBe(total);
  });

  it('seats a newcomer between hands: dealt in next hand, posting a big blind once', () => {
    const table = new Table({
      id: 'join',
      seats: seats([1000, 1000, 1000]),
      levels: [{ smallBlind: 50, bigBlind: 100 }],
      dealer: new CryptoDealer(),
      firstButton: 0,
    });
    table.startHand();
    // Sits down mid-hand: not in this one.
    const seat = table.addSeat({ id: 'new', name: 'Newcomer', stack: 1000 });
    expect(seat).toBe(3);
    expect(table.handSeat(seat)).toBeNull();
    expect(table.owesBlind(seat)).toBe(true);
    finishWithChecks(table);

    const second = table.startHand();
    expect(table.handSeats).toEqual([0, 1, 2, 3]);
    const posted = second.publicView().events.filter((e) => e.type === 'blind' && table.tableSeat(e.seat) === seat);
    expect(posted).toHaveLength(1);
    expect(table.owesBlind(seat)).toBe(false);
    finishWithChecks(table);
    expect(table.seats.reduce((a, s) => a + s.stack, 0)).toBe(4000);

    // Only once: the third hand has no post.
    const third = table.startHand();
    expect(third.publicView().events.some((e) => e.type === 'blind' && e.blind === 'post')).toBe(false);
  });

  it('seats someone before the first hand without a post', () => {
    const table = new Table({ id: 'early', seats: seats([1000, 1000]), levels: [{ smallBlind: 50, bigBlind: 100 }], dealer: new CryptoDealer(), firstButton: 0 });
    const seat = table.addSeat({ id: 'early-bird', name: 'Early', stack: 1000 });
    expect(table.owesBlind(seat)).toBe(false);
    const hand = table.startHand();
    expect(hand.publicView().events.some((e) => e.type === 'blind' && e.blind === 'post')).toBe(false);
  });

  it('keeps a table to ten seats', () => {
    const table = new Table({ id: 'full', seats: seats(Array(10).fill(100)), levels: [{ smallBlind: 1, bigBlind: 2 }], dealer: new CryptoDealer() });
    expect(() => table.addSeat({ id: 'eleven', name: 'Eleven', stack: 100 })).toThrow(RangeError);
  });
});

