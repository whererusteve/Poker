import {
  CryptoRandomSource,
  IllegalActionError,
  ProvablyFairDealer,
  Table,
  randomInt,
  skilledBotAction,
  verifyDeal,
  type Action,
  type BlindLevel,
  type Card,
  type Dealer,
  type Hand,
  type HandEvent,
  type RandomSource,
} from '@poker/engine';
import type { BotProfile, Speed, TauntMoment } from '../content/content';
import { applyEvent, initialState, type Contestant, type DisplayState, type HandContext } from './display';

/**
 * Runs one match: deals hands, lets the bots think, plays each event out on
 * screen with a pause after it, and waits for you when it's your turn.
 *
 * It has no React in it, so the tests can drive a whole match at full speed
 * with a fake clock.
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

export type EquityFn = (hands: Card[][], board: Card[]) => Promise<number[]>;

export type MatchKind = 'sng' | 'duel' | 'ladder';

export interface MatchSetup {
  kind: MatchKind;
  /** Everyone at the table. Your seat has `profile: null`. Leave yourself out to watch bots play. */
  contestants: Contestant[];
  startingStack: number;
  speed: Speed;
}

export interface ControllerOptions {
  scheduler?: Scheduler;
  /** Randomness for bot decisions and taunts (never for the deck). */
  rng?: RandomSource;
  dealer?: Dealer;
  equity?: EquityFn;
  /** Multiplier for every pause, read live from settings. 0 = no pauses. */
  pace?: () => number;
  /** Shot clock in seconds, read live from settings. 0 = off. */
  shotClock?: () => number;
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

/** Pause after each kind of event, in milliseconds, before pace is applied. */
function pauseAfter(e: HandEvent, state: DisplayState): number {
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
      if (!state.runout) return 650;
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

export class GameController {
  private state: DisplayState;
  private readonly listeners = new Set<() => void>();
  private readonly table: Table;
  private readonly scheduler: Scheduler;
  private readonly rng: RandomSource;
  private readonly equity: EquityFn | null;
  private readonly pace: () => number;
  private readonly shotClock: () => number;
  private readonly humanSeat: number;
  private hand: Hand | null = null;
  private ctx: HandContext | null = null;
  private queue: HandEvent[] = [];
  private seen = 0;
  private timer: unknown = null;
  private clockTimer: unknown = null;
  private bubbleTimers: unknown[] = [];
  private idCounter = 0;
  private disposed = false;
  private lastMainPotWinner: number | null = null;
  private blindsWentUp = false;

  readonly setup: MatchSetup;

  constructor(setup: MatchSetup, options: ControllerOptions = {}) {
    this.setup = setup;
    this.scheduler = options.scheduler ?? realScheduler;
    this.rng = options.rng ?? new CryptoRandomSource();
    this.equity = options.equity ?? null;
    this.pace = options.pace ?? (() => 1);
    this.shotClock = options.shotClock ?? (() => 0);
    this.humanSeat = setup.contestants.findIndex((c) => c.profile === null);
    this.table = new Table({
      id: `${setup.kind}-${Date.now().toString(36)}`,
      seats: setup.contestants.map((c, i) => ({ id: `seat-${i}`, name: c.name, stack: setup.startingStack })),
      levels: blindLevels(setup.speed),
      dealer: options.dealer ?? new ProvablyFairDealer(),
    });
    this.state = initialState(setup.contestants, setup.startingStack);
  }

  // --- For React -----------------------------------------------------------

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): DisplayState => this.state;

  // --- Commands --------------------------------------------------------------

  start(): void {
    if (this.hand || this.disposed) return;
    this.dealNext();
  }

  /** Your move. Returns an error message if the move isn't allowed. */
  act(action: Action): string | null {
    const hand = this.hand;
    const prompt = this.state.prompt;
    if (!hand || !prompt || this.disposed) return 'It is not your turn.';
    const handSeat = this.ctx!.tableSeats.indexOf(this.humanSeat);
    try {
      hand.act(handSeat, action);
    } catch (err) {
      if (err instanceof IllegalActionError) return err.message;
      throw err;
    }
    this.clearClock();
    this.update((s) => {
      s.prompt = null;
    });
    this.pull();
    this.pump();
    return null;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.clearClock();
    for (const t of this.bubbleTimers) this.scheduler.clearTimeout(t);
    this.listeners.clear();
  }

  // --- The loop ----------------------------------------------------------------

  private dealNext(): void {
    if (this.disposed) return;
    const previousBb = this.state.bigBlind;
    const hand = this.table.startHand();
    this.hand = hand;
    const tableSeats = this.table.handSeats.slice();
    const myHandSeat = tableSeats.indexOf(this.humanSeat);
    this.ctx = {
      tableSeats,
      myCards: myHandSeat >= 0 ? hand.seatView(myHandSeat).holeCards : null,
      humanSeat: this.humanSeat,
      nextId: () => ++this.idCounter,
    };
    this.queue = [];
    this.seen = 0;
    this.update((s) => {
      s.handNumber = this.table.handsPlayed;
      s.commitment = this.table.currentFairness?.commitment ?? null;
    });
    this.blindsWentUp = previousBb > 0 && hand.bigBlind > previousBb;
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
    if (this.disposed || this.timer !== null) return;
    const event = this.queue.shift();
    if (event) {
      const before = this.state;
      this.state = applyEvent(this.state, event, this.ctx!);
      this.afterEvent(event, before);
      this.emit();
      this.wait(pauseAfter(event, this.state), () => this.pump());
      return;
    }

    const hand = this.hand!;
    if (hand.isComplete) {
      this.finishHand();
      return;
    }
    const seat = hand.seatToAct!;
    const tableSeat = this.ctx!.tableSeats[seat]!;
    if (tableSeat === this.humanSeat) {
      const legal = hand.legalActions()!;
      const seconds = this.shotClock();
      const now = this.scheduler.now();
      this.update((s) => {
        s.toAct = tableSeat;
        s.prompt = { legal, startedAt: now, deadline: seconds > 0 ? now + seconds * 1000 : null };
      });
      if (seconds > 0) {
        this.clockTimer = this.scheduler.setTimeout(() => {
          this.clockTimer = null;
          if (this.state.prompt) this.act(legal.canCheck ? { type: 'check' } : { type: 'fold' });
        }, seconds * 1000);
      }
      return;
    }

    this.update((s) => {
      s.toAct = tableSeat;
    });
    const profile = this.setup.contestants[tableSeat]!.profile!;
    const think = 450 + randomInt(this.rng, 700);
    this.wait(think, () => {
      const action = skilledBotAction(hand.seatView(seat), this.rng, profile.play);
      hand.act(seat, action);
      this.pull();
      this.pump();
    });
  }

  private finishHand(): void {
    const hand = this.hand!;
    this.table.collect();
    const fairness = this.table.currentFairness;
    if (fairness) {
      const dealt = hand.dealtCards();
      const result = verifyDeal(fairness, dealt);
      const summary = this.summarise(hand);
      this.update((s) => {
        s.history = [{ handNumber: s.handNumber, handId: hand.handId, fairness, dealt, result, summary }, ...s.history].slice(0, 50);
      });
    }

    const me = this.humanSeat >= 0 ? this.table.seats[this.humanSeat]! : null;
    if (me && me.stack === 0) {
      const left = this.table.seatsWithChips().length;
      const by = this.lastMainPotWinner;
      this.finishMatch({
        outcome: 'lose',
        place: left + 1,
        knockedOutBy: by !== null ? this.setup.contestants[by]!.name : null,
      });
      return;
    }
    if (this.table.isOver) {
      this.finishMatch({ outcome: me ? 'win' : 'lose', place: 1, knockedOutBy: null });
      return;
    }
    this.dealNext();
  }

  private finishMatch(r: { outcome: 'win' | 'lose'; place: number; knockedOutBy: string | null }): void {
    this.update((s) => {
      s.status = 'match-over';
      s.toAct = null;
      s.prompt = null;
      s.result = {
        ...r,
        of: this.setup.contestants.length,
        hands: this.table.handsPlayed,
        biggestPot: s.biggestPotWon,
      };
    });
  }

  private summarise(hand: Hand): string {
    const events = hand.publicView().events;
    const awards = events.filter((e): e is Extract<HandEvent, { type: 'pot-awarded' }> => e.type === 'pot-awarded');
    const main = awards[0];
    if (!main) return '';
    const names = main.winners.map((w) => {
      const t = this.ctx!.tableSeats[w]!;
      return t === this.humanSeat ? 'You' : this.setup.contestants[t]!.name;
    });
    const total = awards.reduce((a, e) => a + e.amount, 0);
    return `${names.join(' and ')} ${names.length > 1 || names[0] === 'You' ? 'win' : 'wins'} ${total.toLocaleString('en-US')}${main.description ? ` with ${main.description}` : ''}`;
  }

  // --- Reactions to events: taunts, win chances --------------------------------

  private afterEvent(e: HandEvent, before: DisplayState): void {
    const ctx = this.ctx!;
    const seatOf = (handSeat: number) => ctx.tableSeats[handSeat]!;
    switch (e.type) {
      case 'hand-start':
        if (this.blindsWentUp) {
          const sub = `${e.smallBlind.toLocaleString('en-US')} / ${e.bigBlind.toLocaleString('en-US')}`;
          this.state = { ...this.state, banner: { id: this.nextId(), kind: 'level', text: 'BLINDS UP', sub } };
        }
        break;
      case 'hole-cards-dealt':
        if (this.state.handNumber === 1 && this.setup.kind !== 'sng') {
          for (const c of this.setup.contestants) if (c.profile) this.taunt(this.setup.contestants.indexOf(c), 'hello', 1);
        }
        break;
      case 'action':
        if (e.allIn) this.taunt(seatOf(e.seat), 'allIn', 0.7);
        break;
      case 'all-in-runout':
        this.updateEquity();
        break;
      case 'street':
        if (this.state.runout) this.updateEquity();
        break;
      case 'pot-awarded':
        if (e.potIndex === 0) {
          this.lastMainPotWinner = e.winners.length === 1 ? seatOf(e.winners[0]!) : null;
          if (e.winners.length === 1 && e.amount >= this.state.bigBlind * 15) this.taunt(seatOf(e.winners[0]!), 'bigWin', 0.6);
        }
        break;
      case 'hand-end': {
        for (const seat of this.state.seats) {
          const was = before.seats[seat.index]!;
          if (seat.busted && !was.busted) {
            if (seat.isHuman && this.lastMainPotWinner !== null) this.taunt(this.lastMainPotWinner, 'knockout', 1);
            else if (!seat.isHuman) this.taunt(seat.index, 'busted', 0.8);
          }
        }
        break;
      }
      default:
        break;
    }
  }

  private taunt(tableSeat: number, moment: TauntMoment, probability: number): void {
    const profile: BotProfile | null = this.setup.contestants[tableSeat]?.profile ?? null;
    const lines = profile?.taunts[moment] ?? [];
    if (lines.length === 0 || randomInt(this.rng, 1000) >= probability * 1000) return;
    const text = lines[randomInt(this.rng, lines.length)]!;
    const id = this.nextId();
    this.state = { ...this.state, seats: this.state.seats.map((s) => (s.index === tableSeat ? { ...s, bubble: { id, text } } : s)) };
    const timer = this.scheduler.setTimeout(() => {
      this.update((s) => {
        const seat = s.seats[tableSeat]!;
        if (seat.bubble?.id === id) seat.bubble = null;
      });
    }, Math.max(1500, 3000 * this.pace()));
    this.bubbleTimers.push(timer);
  }

  private updateEquity(): void {
    if (!this.equity) return;
    const live = this.state.seats.filter((s) => s.inHand && !s.folded && s.cards);
    if (live.length < 2 || this.state.board.length >= 5) {
      if (this.state.board.length >= 5) this.update((s) => s.seats.forEach((x) => (x.equity = null)));
      return;
    }
    const handId = this.state.handId;
    const boardLength = this.state.board.length;
    this.equity(live.map((s) => s.cards!), this.state.board).then(
      (eq) => {
        if (this.disposed || this.state.handId !== handId || this.state.board.length !== boardLength) return;
        this.update((s) => {
          live.forEach((x, i) => {
            s.seats[x.index]!.equity = eq[i]!;
          });
        });
      },
      () => undefined,
    );
  }

  // --- Plumbing --------------------------------------------------------------

  private nextId(): number {
    return ++this.idCounter;
  }

  private clearClock(): void {
    if (this.clockTimer !== null) {
      this.scheduler.clearTimeout(this.clockTimer);
      this.clockTimer = null;
    }
  }

  private update(fn: (s: DisplayState) => void): void {
    const next: DisplayState = { ...this.state, seats: this.state.seats.map((s) => ({ ...s })) };
    fn(next);
    this.state = next;
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
