import type { Card } from './cards';
import { provablyFairDeal, newClientSeed, type FairnessRecord } from './fairness';
import { Hand } from './hand';
import { CryptoRandomSource, randomInt } from './random';
import { shuffledDeck } from './shuffle';

/**
 * A table runs a sequence of hands: it moves the button, raises the blinds,
 * gets each deck from a Dealer, and carries stacks from hand to hand.
 *
 * Seat numbers here are fixed table seats. A busted player keeps their seat
 * with 0 chips and is skipped. Inside each Hand, seats are re-numbered to just
 * the players dealt in; `handSeats` maps between the two.
 */

export interface TableSeatInit {
  id: string;
  name: string;
  stack: number;
}

export interface TableSeat extends TableSeatInit {}

export interface BlindLevel {
  smallBlind: number;
  bigBlind: number;
  /** Hands played at this level before moving up. Leave out on the last level. */
  hands?: number;
}

export interface Deal {
  deck: Card[];
  /** Present when the deck can be verified after the hand. */
  fairness: FairnessRecord | null;
}

/** Where each hand's deck comes from. */
export interface Dealer {
  deal(handId: string): Deal;
}

/** A fresh cryptographic shuffle every hand. Fair, but not verifiable afterwards. */
export class CryptoDealer implements Dealer {
  private readonly source = new CryptoRandomSource();
  deal(): Deal {
    return { deck: shuffledDeck(this.source), fairness: null };
  }
}

/**
 * Commit-reveal dealing (plan §4.3). `clientSeeds` supplies each hand's player
 * seeds; by default one fresh seed stands in for "this device".
 */
export class ProvablyFairDealer implements Dealer {
  constructor(private readonly clientSeeds: (handId: string) => string[] = () => [newClientSeed()]) {}
  deal(handId: string): Deal {
    const { deck, record } = provablyFairDeal(handId, this.clientSeeds(handId));
    return { deck, fairness: record };
  }
}

export interface TableConfig {
  id: string;
  seats: readonly TableSeatInit[];
  levels: readonly BlindLevel[];
  dealer: Dealer;
  /** Table seat for the first button. Default: a fair random draw, like cutting for the deal. */
  firstButton?: number;
}

export class Table {
  readonly id: string;
  readonly seats: TableSeat[];
  private readonly levels: readonly BlindLevel[];
  private readonly dealer: Dealer;
  private buttonSeat: number | null;
  private levelIndex = 0;
  private handsAtLevel = 0;
  private handNumber = 0;
  private hand: Hand | null = null;
  private handSeatsMap: number[] = [];
  private fairness: FairnessRecord | null = null;
  /** Table seats that have to post a big blind in their first hand. */
  private readonly owesPost = new Set<number>();

  constructor(config: TableConfig) {
    if (config.seats.length < 2 || config.seats.length > 10) throw new RangeError('A table seats 2 to 10');
    if (config.levels.length === 0) throw new RangeError('At least one blind level is needed');
    this.id = config.id;
    this.seats = config.seats.map((s) => ({ ...s }));
    this.levels = config.levels;
    this.dealer = config.dealer;
    this.buttonSeat = config.firstButton ?? null;
  }

  get currentHand(): Hand | null {
    return this.hand;
  }

  /** Table seat for each seat inside the current hand. */
  get handSeats(): readonly number[] {
    return this.handSeatsMap;
  }

  get button(): number | null {
    return this.buttonSeat;
  }

  get level(): BlindLevel {
    return this.levels[this.levelIndex]!;
  }

  get handsPlayed(): number {
    return this.handNumber;
  }

  /** The current hand's fairness record. Reveal it (with the hand's dealt cards) only when the hand is over. */
  get currentFairness(): FairnessRecord | null {
    return this.fairness;
  }

  /**
   * Someone sits down after the game has started. They get the next seat
   * round the table and are dealt in from the next hand, paying a big blind to
   * join (see HandConfig.posts). Before the first hand, they just play.
   * Returns their table seat.
   */
  addSeat(init: TableSeatInit): number {
    if (this.seats.length >= 10) throw new RangeError('A table seats 2 to 10');
    if (!Number.isSafeInteger(init.stack) || init.stack <= 0) throw new RangeError('A new seat needs chips');
    if (this.seats.some((s) => s.id === init.id)) throw new RangeError(`Duplicate seat id ${init.id}`);
    this.seats.push({ ...init });
    const seat = this.seats.length - 1;
    if (this.handNumber > 0) this.owesPost.add(seat);
    return seat;
  }

  /** Whether a seat still has to post a big blind to be dealt in. */
  owesBlind(seat: number): boolean {
    return this.owesPost.has(seat);
  }

  seatsWithChips(): number[] {
    return this.seats.flatMap((s, i) => (s.stack > 0 ? [i] : []));
  }

  get isOver(): boolean {
    return this.seatsWithChips().length < 2;
  }

  /** Deal the next hand. The previous one must be finished. */
  startHand(): Hand {
    if (this.hand && !this.hand.isComplete) throw new Error('The current hand is still being played');
    if (this.hand) this.collect();
    const live = this.seatsWithChips();
    if (live.length < 2) throw new Error('Not enough players with chips');

    // Button: a fair draw for the first hand, then the next seat with chips.
    if (this.buttonSeat === null) {
      this.buttonSeat = live[randomInt(new CryptoRandomSource(), live.length)]!;
    } else if (this.handNumber > 0) {
      this.buttonSeat = this.nextSeatWithChips(this.buttonSeat);
    } else if (this.seats[this.buttonSeat]!.stack === 0) {
      this.buttonSeat = this.nextSeatWithChips(this.buttonSeat);
    }

    // Blinds go up on schedule.
    const current = this.levels[this.levelIndex]!;
    if (current.hands !== undefined && this.handsAtLevel >= current.hands && this.levelIndex < this.levels.length - 1) {
      this.levelIndex++;
      this.handsAtLevel = 0;
    }
    const level = this.levels[this.levelIndex]!;

    this.handNumber++;
    this.handsAtLevel++;
    const handId = `${this.id}-${this.handNumber}`;
    const { deck, fairness } = this.dealer.deal(handId);
    this.fairness = fairness;
    this.handSeatsMap = live;
    const posts = live.flatMap((s, handSeat) => (this.owesPost.has(s) ? [handSeat] : []));
    this.hand = new Hand({
      handId,
      players: live.map((s) => ({ id: this.seats[s]!.id, stack: this.seats[s]!.stack })),
      button: live.indexOf(this.buttonSeat),
      smallBlind: level.smallBlind,
      bigBlind: level.bigBlind,
      deck,
      posts,
    });
    for (const s of live) this.owesPost.delete(s);
    return this.hand;
  }

  /** Copy the finished hand's stacks back to the table seats. Safe to call more than once. */
  collect(): void {
    const hand = this.hand;
    if (!hand || !hand.isComplete) return;
    const result = hand.handResult!;
    this.handSeatsMap.forEach((tableSeat, handSeat) => {
      this.seats[tableSeat]!.stack = result.stacks[handSeat]!;
    });
  }

  /** Map a seat inside the current hand to its table seat. */
  tableSeat(handSeat: number): number {
    const s = this.handSeatsMap[handSeat];
    if (s === undefined) throw new RangeError(`No hand seat ${handSeat}`);
    return s;
  }

  /** Map a table seat to its seat in the current hand, or null if not dealt in. */
  handSeat(tableSeat: number): number | null {
    const i = this.handSeatsMap.indexOf(tableSeat);
    return i === -1 ? null : i;
  }

  private nextSeatWithChips(from: number): number {
    const n = this.seats.length;
    for (let k = 1; k <= n; k++) {
      const s = (from + k) % n;
      if (this.seats[s]!.stack > 0) return s;
    }
    throw new Error('No seat has chips');
  }
}
