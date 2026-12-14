import { describe, expect, it } from 'vitest';
import {
  BOT_STYLES,
  Hand,
  Table,
  monteCarloEquity,
  parseCards,
  shuffledDeck,
  simpleBotAction,
  skilledBotAction,
  type Dealer,
  type Personality,
  type RandomSource,
} from '../src/index';
import { makeHand, seededSource } from './helpers';

/** A repeatable dealer for tests: same seed label, same decks. */
function seededDealer(label: string): Dealer {
  const rng = seededSource(label);
  return { deal: () => ({ deck: shuffledDeck(rng), fairness: null }) };
}

const SHARP: Personality = { ...BOT_STYLES.shark, skill: 0.9 };

describe('Monte Carlo equity', () => {
  it('puts pocket aces at about 85% against one random hand', () => {
    const eq = monteCarloEquity(parseCards('As Ah'), [], 1, seededSource('mc-aa'), 20_000);
    expect(eq).toBeGreaterThan(0.835);
    expect(eq).toBeLessThan(0.87);
  });

  it('knows the nuts on the river are a lock', () => {
    const eq = monteCarloEquity(parseCards('Ah Kh'), parseCards('Qh Jh Th 2c 3d'), 3, seededSource('mc-nuts'), 500);
    expect(eq).toBe(1);
  });
});

describe('skilled bot facing an all-in', () => {
  // Heads-up, 75 big blinds deep: the button shoves, the big blind decides.
  function answer(hole: string, p: Personality): string {
    const hand = makeHand({ stacks: [1500, 1500], smallBlind: 10, bigBlind: 20, hole: ['7c 2d', hole] });
    hand.act(0, { type: 'raise', to: 1500 });
    return skilledBotAction(hand.seatView(1), seededSource(`shove-${hole}`), p).type;
  }
  const rock: Personality = { ...BOT_STYLES.rock, skill: 0.6 };
  const maniac: Personality = { ...BOT_STYLES.maniac, skill: 0.6 };

  it('never folds pocket aces, whatever its style', () => {
    for (const p of [rock, maniac, SHARP, { ...BOT_STYLES.station, skill: 0.5 }]) {
      expect(answer('As Ah', p)).toBe('call');
    }
  });

  it('folds junk, even as a maniac', () => {
    expect(answer('9c 3d', maniac)).toBe('fold');
    expect(answer('9c 3d', rock)).toBe('fold');
  });

  it('calls wider as a maniac than as a rock', () => {
    // Eights: a good hand, not a great one.
    expect(answer('8c 8d', maniac)).toBe('call');
    expect(answer('8c 8d', rock)).toBe('fold');
  });
});

describe('skilled bot', () => {
  it('only ever makes legal moves, across many random hands and table sizes', () => {
    const rng = seededSource('skilled-legal');
    const deals = seededDealer('skilled-legal-deals');
    const people: Personality[] = [
      { ...BOT_STYLES.rock, skill: 0.6 },
      { ...BOT_STYLES.maniac, skill: 0.8 },
      { ...BOT_STYLES.station, skill: 0.5 },
      SHARP,
    ];
    for (let i = 0; i < 300; i++) {
      const n = 2 + (i % 8);
      const hand = new Hand({
        handId: `legal-${i}`,
        players: Array.from({ length: n }, (_, s) => ({ id: `p${s}`, stack: 200 + ((i * 37 + s * 211) % 3000) })),
        button: i % n,
        smallBlind: 10,
        bigBlind: 20,
        deck: deals.deal(`legal-${i}`).deck,
      });
      let guard = 0;
      while (!hand.isComplete) {
        const seat = hand.seatToAct!;
        hand.act(seat, skilledBotAction(hand.seatView(seat), rng, people[seat % people.length]!));
        if (++guard > 200) throw new Error('hand did not finish');
      }
    }
  });

  it('beats the simple bot heads-up most of the time: better play, same cards', () => {
    const rng: RandomSource = seededSource('skilled-vs-simple');
    let skilledWins = 0;
    const matches = 40;
    for (let m = 0; m < matches; m++) {
      // Swap seats every match so neither bot gets the better side of the deck.
      const skilledSeat = m % 2;
      const table = new Table({
        id: `duel-${m}`,
        seats: [
          { id: 'a', name: 'A', stack: 1500 },
          { id: 'b', name: 'B', stack: 1500 },
        ],
        levels: [
          { smallBlind: 10, bigBlind: 20, hands: 10 },
          { smallBlind: 20, bigBlind: 40, hands: 10 },
          { smallBlind: 50, bigBlind: 100, hands: 10 },
          { smallBlind: 100, bigBlind: 200 },
        ],
        dealer: seededDealer(`duel-deals-${Math.floor(m / 2)}`),
        firstButton: 0,
      });
      while (!table.isOver && table.handsPlayed < 500) {
        const hand = table.startHand();
        while (!hand.isComplete) {
          const seat = hand.seatToAct!;
          const view = hand.seatView(seat);
          hand.act(
            seat,
            table.tableSeat(seat) === skilledSeat ? skilledBotAction(view, rng, SHARP) : simpleBotAction(view, rng, BOT_STYLES.shark),
          );
        }
        table.collect();
      }
      if (table.seats[skilledSeat]!.stack > table.seats[1 - skilledSeat]!.stack) skilledWins++;
    }
    expect(skilledWins / matches).toBeGreaterThan(0.6);
  });
});
