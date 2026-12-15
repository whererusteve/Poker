import {
  CryptoRandomSource,
  IllegalActionError,
  ProvablyFairDealer,
  Table,
  randomInt,
  skilledBotAction,
  type Action,
  type BlindLevel,
  type Dealer,
  type Hand,
  type HandEvent,
  type LegalActions,
  type RandomSource,
} from '@poker/engine';
import type { Speed, TauntMoment } from './content';
import type { Contestant } from './display';
import type { Audience, RevealedHand, TableMsg } from './messages';

/**
 * The dealer's side of a match: deals hands, lets the bots think, waits for
 * each person when it's their turn, keeps the shot clock, and works out who
 * finished where. It never draws anything. Everything it has to say goes out
 * as messages (see messages.ts), to the whole table or to one seat.
 *
 * The same runner deals the solo game in your browser and the online game on
 * the server.
 */

export interface Scheduler {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realScheduler: Scheduler = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type MatchKind = 'sng' | 'duel' | 'ladder' | 'online';

export interface MatchSetup {
  kind: MatchKind;
  /** Everyone at the table. People have `profile: null`; bots have their personality. */
  contestants: Contestant[];
  startingStack: number;
  speed: Speed;
}

export interface RunnerOptions {
  scheduler?: Scheduler;
  /** Randomness for bot decisions and taunts (never for the deck). */
  rng?: RandomSource;
  dealer?: Dealer;
  /** Multiplier for every pause, read live. 0 = no pauses. */
  pace?: () => number;
  /** Shot clock in seconds, read live. 0 = off. */
  shotClock?: () => number;
  /**
   * When to reveal each hand's seeds. Solo: straight after the hand. Online:
   * when the match ends, because a revealed deck shows the cards everyone
   * folded, and that would give away how people play while the match is on.
   */
  reveal?: 'each-hand' | 'end';
  /** True for a person who has dropped their connection: they're checked or folded for, quickly. */
  isAway?: (seat: number) => boolean;
  /** For tests: a fixed table id and first button, so a match can be replayed exactly. */
  tableId?: string;
  firstButton?: number;
}

const BLIND_LADDER: [number, number][] = [
  [10, 20], [15, 30], [25, 50], [50, 100], [75, 150], [100, 200], [150, 300], [200, 400],
  [300, 600], [400, 800], [500, 1000], [750, 1500], [1000, 2000], [1500, 3000], [2000, 4000],
];
export const HANDS_PER_LEVEL: Record<Speed, number> = { normal: 10, turbo: 6, hyper: 3 };

export function blindLevels(speed: Speed): BlindLevel[] {
  const hands = HANDS_PER_LEVEL[speed];
  return BLIND_LADDER.map(([smallBlind, bigBlind], i) =>
    i === BLIND_LADDER.length - 1 ? { smallBlind, bigBlind } : { smallBlind, bigBlind, hands },
  );
}

/** How long an away player's turn lasts before the dealer acts for them. */
export const AWAY_MS = 1500;

/** Pause after each kind of event, in milliseconds, before pace is applied. */
function pauseAfter(e: HandEvent, runout: boolean): number {
  switch (e.type) {
    case 'hand-start':
      return 250;
    case 'blind':
      return 200;
    case 'hole-cards-dealt':
      return 650;
    case 'action':
      return e.allIn ? 1100 : 350;
    case 'street':
      if (!runout) return 650;
      return e.street === 'river' ? 2400 : 1700;
    case 'all-in-runout':
      return 1800;
    case 'uncalled-returned':
      return 300;
    case 'showdown':
      return 1300;
    case 'pot-awarded':
      return 1600;
    case 'hand-end':
      return 1200;
  }
}

export class MatchRunner {
  readonly setup: MatchSetup;
  private readonly table: Table;
  private readonly send: (to: Audience, msg: TableMsg) => void;
  private readonly scheduler: Scheduler;
  private readonly rng: RandomSource;
  private readonly pace: () => number;
  private readonly shotClock: () => number;
  private readonly revealMode: 'each-hand' | 'end';
  private readonly isAway: (seat: number) => boolean;
  private readonly people: Set<number>;
  private hand: Hand | null = null;
  private tableSeats: number[] = [];
  private queue: HandEvent[] = [];
  private seen = 0;
  private timer: unknown = null;
  private clockTimer: unknown = null;
  private prompted: { seat: number; legal: LegalActions; deadline: number | null } | null = null;
  private runout = false;
  private bigBlind = 0;
  private startStacks: number[] = [];
  private lastMainPotWinner: number | null = null;
  private readonly out = new Set<number>();
  private readonly pendingReveals: RevealedHand[] = [];
  private finished = false;
  private disposed = false;

  constructor(setup: MatchSetup, options: RunnerOptions, send: (to: Audience, msg: TableMsg) => void) {
    // Our own copy: people can sit down mid-game, and the caller's list stays as it started.
    this.setup = { ...setup, contestants: setup.contestants.slice() };
    this.send = send;
    this.scheduler = options.scheduler ?? realScheduler;
    this.rng = options.rng ?? new CryptoRandomSource();
    this.pace = options.pace ?? (() => 1);
    this.shotClock = options.shotClock ?? (() => 0);
    this.revealMode = options.reveal ?? 'each-hand';
    this.isAway = options.isAway ?? (() => false);
    this.people = new Set(setup.contestants.flatMap((c, i) => (c.profile === null ? [i] : [])));
    this.table = new Table({
      id: options.tableId ?? `${setup.kind}-${Date.now().toString(36)}`,
      seats: setup.contestants.map((c, i) => ({ id: `seat-${i}`, name: c.name, stack: setup.startingStack })),
      levels: blindLevels(setup.speed),
      dealer: options.dealer ?? new ProvablyFairDealer(),
      firstButton: options.firstButton,
    });
  }

  get isOver(): boolean {
    return this.finished;
  }

  /** Seats at the table, including anyone who's out. */
  get seatCount(): number {
    return this.setup.contestants.length;
  }

  /**
   * Someone sits down in the middle of the game, with the starting stack.
   * They're dealt in from the next hand and post a big blind to join (unless
   * the first hand hasn't been dealt yet). Returns their seat, or null if the
   * match is over.
   */
  seat(contestant: Contestant): number | null {
    if (this.finished || this.disposed) return null;
    const seat = this.table.addSeat({ id: `seat-${this.setup.contestants.length}`, name: contestant.name, stack: this.setup.startingStack });
    this.setup.contestants.push(contestant);
    if (contestant.profile === null) this.people.add(seat);
    this.send('all', { t: 'seated', seat, contestant, stack: this.setup.startingStack });
    return seat;
  }

  start(): void {
    if (this.hand || this.disposed) return;
    this.dealNext();
  }

  /** A person's move. Returns a message if it isn't allowed. */
  act(seat: number, action: Action): string | null {
    const hand = this.hand;
    if (!hand || this.disposed || this.finished || this.prompted?.seat !== seat) return 'It is not your turn.';
    try {
      hand.act(this.tableSeats.indexOf(seat), action);
    } catch (err) {
      if (err instanceof IllegalActionError) return err.message;
      throw err;
    }
    this.prompted = null;
    this.clearClock();
    this.pull();
    this.pump();
    return null;
  }

  /** The prompt a seat is waiting on, with the time left, for a player who reconnects. */
  currentPrompt(seat: number): Extract<TableMsg, { t: 'prompt' }> | null {
    const p = this.prompted;
    if (!p || p.seat !== seat) return null;
    const ms = p.deadline === null ? null : Math.max(0, p.deadline - this.scheduler.now());
    return { t: 'prompt', legal: p.legal, ms };
  }

  /** A player's connection changed. If it's their turn and they've gone, don't keep the table waiting. */
  nudge(seat: number): void {
    const p = this.prompted;
    if (!p || p.seat !== seat || !this.isAway(seat)) return;
    const left = p.deadline === null ? Infinity : p.deadline - this.scheduler.now();
    if (left > AWAY_MS) this.armClock(AWAY_MS);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.clearClock();
  }

  // --- The loop ----------------------------------------------------------------

  private dealNext(): void {
    if (this.disposed) return;
    const previousBb = this.bigBlind;
    this.startStacks = this.table.seats.map((s) => s.stack);
    const hand = this.table.startHand();
    this.hand = hand;
    this.tableSeats = this.table.handSeats.slice();
    this.queue = [];
    this.seen = 0;
    this.runout = false;
    this.bigBlind = hand.bigBlind;
    this.send('all', {
      t: 'hand',
      handNumber: this.table.handsPlayed,
      handId: hand.handId,
      tableSeats: this.tableSeats.slice(),
      commitment: this.table.currentFairness?.commitment ?? null,
      blindsUp: previousBb > 0 && hand.bigBlind > previousBb,
    });
    // Each person gets their own two cards, and nobody else's.
    this.tableSeats.forEach((tableSeat, handSeat) => {
      if (this.people.has(tableSeat)) this.send(tableSeat, { t: 'cards', cards: hand.seatView(handSeat).holeCards.slice() });
    });
    this.pull();
    this.pump();
  }

  private pull(): void {
    const events = this.hand!.publicView().events;
    this.queue.push(...events.slice(this.seen));
    this.seen = events.length;
  }

  private wait(ms: number, fn: () => void): void {
    const scaled = Math.round(ms * this.pace());
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      if (!this.disposed) fn();
    }, scaled);
  }

  private pump(): void {
    if (this.disposed || this.finished || this.timer !== null) return;
    const event = this.queue.shift();
    if (event) {
      if (event.type === 'all-in-runout') this.runout = true;
      this.send('all', { t: 'event', e: event });
      this.afterEvent(event);
      this.wait(pauseAfter(event, this.runout), () => this.pump());
      return;
    }

    const hand = this.hand!;
    if (hand.isComplete) {
      this.finishHand();
      return;
    }
    const seat = hand.seatToAct!;
    const tableSeat = this.tableSeats[seat]!;
    this.send('all', { t: 'turn', seat: tableSeat });

    if (this.people.has(tableSeat)) {
      const legal = hand.legalActions()!;
      const seconds = this.shotClock();
      const ms = this.isAway(tableSeat) ? AWAY_MS : seconds > 0 ? seconds * 1000 : null;
      this.prompted = { seat: tableSeat, legal, deadline: ms === null ? null : this.scheduler.now() + ms };
      this.send(tableSeat, { t: 'prompt', legal, ms });
      if (ms !== null) this.armClock(ms);
      return;
    }

    const profile = this.setup.contestants[tableSeat]!.profile!;
    const think = 450 + randomInt(this.rng, 700);
    this.wait(think, () => {
      hand.act(seat, skilledBotAction(hand.seatView(seat), this.rng, profile.play));
      this.pull();
      this.pump();
    });
  }

  private finishHand(): void {
    const hand = this.hand!;
    this.table.collect();
    const fairness = this.table.currentFairness;
    if (fairness) {
      const revealed: RevealedHand = { handNumber: this.table.handsPlayed, handId: hand.handId, fairness, dealt: hand.dealtCards() };
      if (this.revealMode === 'each-hand') this.send('all', { t: 'reveal', hands: [revealed] });
      else this.pendingReveals.push(revealed);
    }

    // Who went out this hand. Two at once: the one who started the hand with more chips finishes higher.
    const stack = (s: number) => this.table.seats[s]!.stack;
    const alive = this.table.seatsWithChips();
    const newlyOut = this.tableSeats
      .filter((s) => stack(s) === 0 && !this.out.has(s))
      .sort((a, b) => this.startStacks[b]! - this.startStacks[a]!);
    let place = alive.length + 1;
    for (const s of newlyOut) {
      this.out.add(s);
      this.send('all', { t: 'out', seat: s, place: place++, by: this.lastMainPotWinner !== s ? this.lastMainPotWinner : null });
    }

    const peopleLeft = [...this.people].some((s) => stack(s) > 0);
    if (this.table.isOver || (this.people.size > 0 && !peopleLeft)) {
      // Anyone still holding chips is ranked by how many.
      const ranked = alive.slice().sort((a, b) => stack(b) - stack(a));
      for (let i = ranked.length - 1; i >= 1; i--) {
        this.out.add(ranked[i]!);
        this.send('all', { t: 'out', seat: ranked[i]!, place: i + 1, by: null });
      }
      if (this.pendingReveals.length > 0) this.send('all', { t: 'reveal', hands: this.pendingReveals.splice(0) });
      this.finished = true;
      this.send('all', { t: 'over', winner: ranked[0] ?? null });
      return;
    }
    this.dealNext();
  }

  // --- Reactions to events: taunts ----------------------------------------------

  private afterEvent(e: HandEvent): void {
    const seatOf = (handSeat: number) => this.tableSeats[handSeat]!;
    switch (e.type) {
      case 'hole-cards-dealt':
        if (this.table.handsPlayed === 1 && this.setup.kind !== 'sng' && this.setup.kind !== 'online') {
          this.setup.contestants.forEach((c, i) => c.profile && this.taunt(i, 'hello', 1));
        }
        break;
      case 'action':
        if (e.allIn) this.taunt(seatOf(e.seat), 'allIn', 0.7);
        break;
      case 'pot-awarded':
        if (e.potIndex === 0) {
          this.lastMainPotWinner = e.winners.length === 1 ? seatOf(e.winners[0]!) : null;
          if (e.winners.length === 1 && e.amount >= this.bigBlind * 15) this.taunt(seatOf(e.winners[0]!), 'bigWin', 0.6);
        }
        break;
      case 'hand-end':
        e.stacks.forEach((chips, handSeat) => {
          if (chips > 0) return;
          const seat = seatOf(handSeat);
          if (this.people.has(seat)) {
            if (this.lastMainPotWinner !== null) this.taunt(this.lastMainPotWinner, 'knockout', 1);
          } else {
            this.taunt(seat, 'busted', 0.8);
          }
        });
        break;
      default:
        break;
    }
  }

  private taunt(seat: number, moment: TauntMoment, probability: number): void {
    const lines = this.setup.contestants[seat]?.profile?.taunts[moment] ?? [];
    if (lines.length === 0 || randomInt(this.rng, 1000) >= probability * 1000) return;
    this.send('all', { t: 'bubble', seat, text: lines[randomInt(this.rng, lines.length)]! });
  }

  // --- The shot clock ------------------------------------------------------------

  private armClock(ms: number): void {
    this.clearClock();
    const p = this.prompted!;
    p.deadline = this.scheduler.now() + ms;
    this.clockTimer = this.scheduler.setTimeout(() => {
      this.clockTimer = null;
      if (this.prompted === p) this.act(p.seat, p.legal.canCheck ? { type: 'check' } : { type: 'fold' });
    }, ms);
  }

  private clearClock(): void {
    if (this.clockTimer !== null) {
      this.scheduler.clearTimeout(this.clockTimer);
      this.clockTimer = null;
    }
  }
}
