import type { Card } from './cards';
import { describeAgainst, describeScore, evaluate } from './evaluator';
import { buildPots } from './pots';
import { isCompleteDeck } from './shuffle';

/**
 * One hand of No-Limit Texas Hold'em, from blinds to pushing the pot.
 *
 * The Hand is the only place the hidden cards live. Everything outside it
 * (the screen, the bots, the broadcast booth) sees the hand through
 * `publicView()` or `seatView(seat)`, which only contain what that seat is
 * allowed to know. That's the "information firewall" from the plan.
 */

export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type Phase = Street | 'complete';

export interface HandPlayerInit {
  id: string;
  stack: number;
}

export interface HandConfig {
  handId: string;
  /** Everyone dealt in, in seat order (clockwise). Every stack must be above zero. */
  players: readonly HandPlayerInit[];
  /** Index into `players` of the dealer button. */
  button: number;
  smallBlind: number;
  bigBlind: number;
  /** A complete, already-shuffled 52-card deck. Cards come off the front. */
  deck: readonly Card[];
  /**
   * Seats that pay a big blind to be dealt in: players joining a game that's
   * already under way. The post is live, like the big blind: it counts towards
   * calling, and its owner can still check or raise when the action comes back.
   * In the big blind's seat the big blind is the post; in the small blind's seat
   * they post a full big blind instead of the small one.
   */
  posts?: readonly number[];
}

export type Action =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  /** Bet or raise so that your total for this street is `to`. "bet" and "raise" are interchangeable. */
  | { type: 'bet'; to: number }
  | { type: 'raise'; to: number }
  | { type: 'allIn' };

export interface LegalActions {
  seat: number;
  canCheck: boolean;
  /** Chips needed to call, already capped at the player's stack. 0 when checking is possible. */
  toCall: number;
  /** Calling would put the player all-in. */
  callIsAllIn: boolean;
  canBetOrRaise: boolean;
  /** "bet" if nobody has bet this street yet, otherwise "raise". */
  aggressiveVerb: 'bet' | 'raise';
  /** Smallest legal street total for a bet or raise. Going all-in for less is always allowed (that's `maxTo`). */
  minTo: number;
  /** Street total if the player puts in every chip. */
  maxTo: number;
}

export type PublicActionName = 'fold' | 'check' | 'call' | 'bet' | 'raise';

/** Everything that happens in a hand, in order. None of these events contain hidden cards. */
export type HandEvent =
  | {
      type: 'hand-start';
      handId: string;
      button: number;
      smallBlindSeat: number;
      bigBlindSeat: number;
      smallBlind: number;
      bigBlind: number;
      stacks: number[];
    }
  /** `post`: a big blind paid to join the game (see HandConfig.posts). */
  | { type: 'blind'; seat: number; blind: 'small' | 'big' | 'post'; amount: number; allIn: boolean }
  | { type: 'hole-cards-dealt' }
  | {
      type: 'action';
      seat: number;
      action: PublicActionName;
      /** Chips added by this action. */
      amount: number;
      /** The player's total for this street afterwards. */
      to: number;
      allIn: boolean;
      /** For bets and raises: whether it was a full raise (which reopens the betting). */
      fullRaise: boolean;
    }
  | { type: 'street'; street: Exclude<Street, 'preflop'>; cards: Card[]; board: Card[] }
  /** Betting is over with two or more players still in. Their cards are turned face up and the board runs out. */
  | { type: 'all-in-runout'; hands: { seat: number; cards: Card[] }[] }
  | { type: 'uncalled-returned'; seat: number; amount: number }
  | { type: 'showdown'; hands: { seat: number; cards: Card[]; score: number; description: string }[] }
  | {
      type: 'pot-awarded';
      potIndex: number;
      amount: number;
      eligible: number[];
      winners: number[];
      shares: number[];
      byShowdown: boolean;
      /** The winning hand, when it was decided by cards. */
      description: string | null;
    }
  | { type: 'hand-end'; stacks: number[] };

export interface PlayerView {
  seat: number;
  id: string;
  stack: number;
  committedStreet: number;
  committedTotal: number;
  folded: boolean;
  allIn: boolean;
  /** Only filled in once the cards have been turned face up for everyone. */
  holeCards: Card[] | null;
}

export interface PublicView {
  handId: string;
  phase: Phase;
  board: Card[];
  button: number;
  smallBlind: number;
  bigBlind: number;
  currentBet: number;
  /** Total chips in the middle, including this street's bets. */
  pot: number;
  toAct: number | null;
  players: PlayerView[];
  events: HandEvent[];
}

export interface SeatView extends PublicView {
  seat: number;
  holeCards: Card[];
  /** Filled in only when it's this seat's turn. */
  legal: LegalActions | null;
}

export interface HandResult {
  stacks: number[];
  /** Chips won or lost this hand, per seat. */
  net: number[];
  wentToShowdown: boolean;
}

export class IllegalActionError extends Error {
  override name = 'IllegalActionError';
}

interface PlayerState {
  seat: number;
  id: string;
  stack: number;
  committedStreet: number;
  committedTotal: number;
  hole: Card[];
  folded: boolean;
  allIn: boolean;
  /** Has acted voluntarily on this street (posting a blind doesn't count). */
  hasActed: boolean;
  /** The street's bet level when this player last acted. Drives the short all-in reopen rule. */
  actedAtBet: number;
  revealed: boolean;
}

const NEXT_STREET: Record<Street, Exclude<Street, 'preflop'> | null> = {
  preflop: 'flop',
  flop: 'turn',
  turn: 'river',
  river: null,
};

function assertChips(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive whole number of chips, got ${value}`);
  }
}

export class Hand {
  readonly handId: string;
  readonly button: number;
  readonly smallBlind: number;
  readonly bigBlind: number;
  readonly smallBlindSeat: number;
  readonly bigBlindSeat: number;

  private readonly players: PlayerState[];
  private readonly deck: readonly Card[];
  private deckPos = 0;
  private readonly board: Card[] = [];
  private phase: Phase = 'preflop';
  private currentBet = 0;
  /** Size of the last full bet or raise this street; the next raise must be at least this much more. */
  private minRaise: number;
  private toAct: number | null = null;
  private readonly events: HandEvent[] = [];
  private readonly startingStacks: number[];
  private result: HandResult | null = null;

  constructor(config: HandConfig) {
    const n = config.players.length;
    if (n < 2 || n > 10) throw new RangeError('A hand needs 2 to 10 players');
    if (!Number.isInteger(config.button) || config.button < 0 || config.button >= n) {
      throw new RangeError('button must be a seat index');
    }
    assertChips(config.smallBlind, 'smallBlind');
    assertChips(config.bigBlind, 'bigBlind');
    if (config.smallBlind > config.bigBlind) throw new RangeError('smallBlind cannot exceed bigBlind');
    if (!isCompleteDeck(config.deck)) throw new RangeError('deck must hold all 52 cards exactly once');
    const posts = new Set(config.posts ?? []);
    for (const seat of posts) {
      if (!Number.isInteger(seat) || seat < 0 || seat >= n) throw new RangeError('posts must be seat indexes');
    }
    const ids = new Set<string>();
    config.players.forEach((p, i) => {
      assertChips(p.stack, `players[${i}].stack`);
      if (ids.has(p.id)) throw new RangeError(`Duplicate player id ${p.id}`);
      ids.add(p.id);
    });

    this.handId = config.handId;
    this.button = config.button;
    this.smallBlind = config.smallBlind;
    this.bigBlind = config.bigBlind;
    this.minRaise = config.bigBlind;
    this.deck = config.deck.slice();
    this.players = config.players.map((p, seat) => ({
      seat,
      id: p.id,
      stack: p.stack,
      committedStreet: 0,
      committedTotal: 0,
      hole: [],
      folded: false,
      allIn: false,
      hasActed: false,
      actedAtBet: 0,
      revealed: false,
    }));
    this.startingStacks = this.players.map((p) => p.stack);

    // Heads-up, the button is the small blind. Otherwise the blinds are the next two seats.
    if (n === 2) {
      this.smallBlindSeat = this.button;
      this.bigBlindSeat = (this.button + 1) % n;
    } else {
      this.smallBlindSeat = (this.button + 1) % n;
      this.bigBlindSeat = (this.button + 2) % n;
    }

    this.emit({
      type: 'hand-start',
      handId: this.handId,
      button: this.button,
      smallBlindSeat: this.smallBlindSeat,
      bigBlindSeat: this.bigBlindSeat,
      smallBlind: this.smallBlind,
      bigBlind: this.bigBlind,
      stacks: this.startingStacks.slice(),
    });

    if (posts.has(this.smallBlindSeat) && this.smallBlindSeat !== this.bigBlindSeat) {
      this.postBlind(this.smallBlindSeat, 'post', this.bigBlind);
    } else {
      this.postBlind(this.smallBlindSeat, 'small', this.smallBlind);
    }
    this.postBlind(this.bigBlindSeat, 'big', this.bigBlind);
    // Everyone else joining this hand, in seat order after the big blind.
    for (let k = 1; k <= n; k++) {
      const seat = (this.bigBlindSeat + k) % n;
      if (posts.has(seat) && seat !== this.smallBlindSeat && seat !== this.bigBlindSeat) this.postBlind(seat, 'post', this.bigBlind);
    }
    // The amount to call is the full big blind, even if the big blind is all-in for less.
    this.currentBet = this.bigBlind;

    // Two rounds of one card each, starting left of the button.
    for (let round = 0; round < 2; round++) {
      for (let k = 1; k <= n; k++) this.players[(this.button + k) % n]!.hole.push(this.draw());
    }
    this.emit({ type: 'hole-cards-dealt' });

    // Preflop, heads-up the button acts first; otherwise the seat after the big blind.
    const first = n === 2 ? this.button : (this.bigBlindSeat + 1) % n;
    this.advance(first);
  }

  // ───────────────────────────── reading the hand ─────────────────────────────

  get isComplete(): boolean {
    return this.phase === 'complete';
  }

  get seatToAct(): number | null {
    return this.toAct;
  }

  get currentPhase(): Phase {
    return this.phase;
  }

  get handResult(): HandResult | null {
    return this.result ? structuredClone(this.result) : null;
  }

  get playerCount(): number {
    return this.players.length;
  }

  /** What a spectator, the booth or a replay can see. */
  publicView(): PublicView {
    return {
      handId: this.handId,
      phase: this.phase,
      board: this.board.slice(),
      button: this.button,
      smallBlind: this.smallBlind,
      bigBlind: this.bigBlind,
      currentBet: this.currentBet,
      pot: this.players.reduce((sum, p) => sum + p.committedTotal, 0),
      toAct: this.toAct,
      players: this.players.map((p) => ({
        seat: p.seat,
        id: p.id,
        stack: p.stack,
        committedStreet: p.committedStreet,
        committedTotal: p.committedTotal,
        folded: p.folded,
        allIn: p.allIn,
        holeCards: p.revealed ? p.hole.slice() : null,
      })),
      events: structuredClone(this.events),
    };
  }

  /** What one player is allowed to see: the public view plus their own two cards. */
  seatView(seat: number): SeatView {
    const p = this.player(seat);
    return {
      ...this.publicView(),
      seat,
      holeCards: p.hole.slice(),
      legal: this.toAct === seat ? this.legalActions() : null,
    };
  }

  /**
   * Every card that came off the deck, in order (hole cards, burns, board).
   * Only available once the hand is over, for "verify this hand". It includes
   * folded players' cards, so online tables release it at the end of the session.
   */
  dealtCards(): Card[] {
    if (!this.isComplete) throw new Error('The deal is only revealed after the hand is over');
    return this.deck.slice(0, this.deckPos);
  }

  legalActions(): LegalActions | null {
    if (this.toAct === null) return null;
    const p = this.player(this.toAct);
    const target = this.callTarget(p);
    const toCall = Math.max(0, Math.min(target - p.committedStreet, p.stack));
    const maxTo = p.committedStreet + p.stack;
    const othersCanStillBet = this.players.some((o) => o !== p && !o.folded && !o.allIn);
    const reopened = !p.hasActed || this.currentBet - p.actedAtBet >= this.minRaise;
    const canBetOrRaise = othersCanStillBet && reopened && maxTo > this.currentBet && p.stack > toCall;
    return {
      seat: p.seat,
      canCheck: toCall === 0,
      toCall,
      callIsAllIn: toCall > 0 && toCall === p.stack,
      canBetOrRaise,
      aggressiveVerb: this.currentBet === 0 ? 'bet' : 'raise',
      minTo: canBetOrRaise ? Math.min(this.currentBet + this.minRaise, maxTo) : 0,
      maxTo: canBetOrRaise ? maxTo : 0,
    };
  }

  // ───────────────────────────── playing the hand ─────────────────────────────

  act(seat: number, action: Action): void {
    if (this.isComplete) throw new IllegalActionError('The hand is over');
    if (seat !== this.toAct) throw new IllegalActionError(`It is seat ${this.toAct}'s turn, not seat ${seat}'s`);
    const p = this.player(seat);
    const legal = this.legalActions()!;

    switch (action.type) {
      case 'fold':
        p.folded = true;
        p.hasActed = true;
        this.emitAction(p, 'fold', 0, false);
        break;

      case 'check':
        if (!legal.canCheck) throw new IllegalActionError(`Can't check: ${legal.toCall} to call`);
        this.markActed(p);
        this.emitAction(p, 'check', 0, false);
        break;

      case 'call':
        if (legal.toCall === 0) throw new IllegalActionError('Nothing to call. Check instead.');
        this.commit(p, legal.toCall);
        this.markActed(p);
        this.emitAction(p, 'call', legal.toCall, false);
        break;

      case 'bet':
      case 'raise':
        this.raiseTo(p, action.to, legal);
        break;

      case 'allIn':
        if (legal.canBetOrRaise) this.raiseTo(p, legal.maxTo, legal);
        else if (legal.toCall > 0) {
          this.commit(p, legal.toCall);
          this.markActed(p);
          this.emitAction(p, 'call', legal.toCall, false);
        } else throw new IllegalActionError('Nothing to put in: check instead');
        break;

      default:
        throw new IllegalActionError(`Unknown action ${(action as { type: string }).type}`);
    }

    this.advance((seat + 1) % this.players.length);
  }

  // ───────────────────────────── internals ─────────────────────────────

  private player(seat: number): PlayerState {
    const p = this.players[seat];
    if (!p) throw new RangeError(`No seat ${seat}`);
    return p;
  }

  private emit(event: HandEvent): void {
    this.events.push(event);
  }

  private emitAction(p: PlayerState, action: PublicActionName, amount: number, fullRaise: boolean): void {
    this.emit({ type: 'action', seat: p.seat, action, amount, to: p.committedStreet, allIn: p.allIn, fullRaise });
  }

  private draw(): Card {
    const card = this.deck[this.deckPos++];
    if (card === undefined) throw new Error('The deck ran out');
    return card;
  }

  private commit(p: PlayerState, amount: number): void {
    if (amount < 0 || amount > p.stack) throw new Error(`Bad commit ${amount} from stack ${p.stack}`);
    p.stack -= amount;
    p.committedStreet += amount;
    p.committedTotal += amount;
    if (p.stack === 0) p.allIn = true;
  }

  private markActed(p: PlayerState): void {
    p.hasActed = true;
    p.actedAtBet = this.currentBet;
  }

  private postBlind(seat: number, blind: 'small' | 'big' | 'post', size: number): void {
    const p = this.player(seat);
    const amount = Math.min(size, p.stack);
    this.commit(p, amount);
    this.emit({ type: 'blind', seat, blind, amount, allIn: p.allIn });
  }

  private raiseTo(p: PlayerState, to: number, legal: LegalActions): void {
    if (!legal.canBetOrRaise) {
      throw new IllegalActionError(
        legal.toCall > 0 ? 'Raising is closed for you here: call or fold' : 'Betting is closed for you here: check',
      );
    }
    if (!Number.isSafeInteger(to)) throw new IllegalActionError('Bet amounts are whole chips');
    if (to > legal.maxTo) throw new IllegalActionError(`You only have enough for ${legal.maxTo}`);
    if (to < legal.minTo && to !== legal.maxTo) {
      throw new IllegalActionError(`The minimum is ${legal.minTo} (or all-in for ${legal.maxTo})`);
    }
    const previousBet = this.currentBet;
    const increase = to - previousBet;
    // A raise smaller than the last full raise (only possible all-in) doesn't reopen the betting.
    const fullRaise = increase >= this.minRaise;
    const added = to - p.committedStreet;
    this.commit(p, added);
    this.currentBet = to;
    if (fullRaise) this.minRaise = increase;
    p.hasActed = true;
    p.actedAtBet = to;
    this.emitAction(p, previousBet === 0 ? 'bet' : 'raise', added, fullRaise);
  }

  /**
   * What this player has to match. Normally the street's bet. But if nobody
   * else can still bet, it's capped at the most any live opponent has put in:
   * you never call chips that nobody can win from you.
   */
  private callTarget(p: PlayerState): number {
    const othersCanStillBet = this.players.some((o) => o !== p && !o.folded && !o.allIn);
    if (othersCanStillBet) return this.currentBet;
    let maxOther = 0;
    for (const o of this.players) {
      if (o !== p && !o.folded) maxOther = Math.max(maxOther, o.committedStreet);
    }
    return Math.min(this.currentBet, maxOther);
  }

  private needsToAct(p: PlayerState): boolean {
    return !p.folded && !p.allIn && (!p.hasActed || p.committedStreet < this.currentBet);
  }

  private roundComplete(): boolean {
    const live = this.players.filter((p) => !p.folded);
    if (live.length <= 1) return true;
    const active = live.filter((p) => !p.allIn);
    if (active.length === 0) return true;
    if (active.length === 1) {
      const p = active[0]!;
      return p.committedStreet >= this.callTarget(p);
    }
    return active.every((p) => p.hasActed && p.committedStreet === this.currentBet);
  }

  private nextToAct(from: number): number {
    const n = this.players.length;
    for (let k = 0; k < n; k++) {
      const p = this.players[(from + k) % n]!;
      if (this.needsToAct(p)) return p.seat;
    }
    throw new Error('Betting round is open but nobody can act');
  }

  /** Move the hand forward until someone has a decision to make, or it's over. */
  private advance(from: number): void {
    for (;;) {
      const live = this.players.filter((p) => !p.folded);
      if (live.length === 1) {
        this.settle(false);
        return;
      }
      if (!this.roundComplete()) {
        this.toAct = this.nextToAct(from);
        return;
      }
      this.toAct = null;
      const street = this.phase as Street;
      if (street === 'river') {
        this.showdown();
        return;
      }
      const canStillBet = live.filter((p) => !p.allIn).length >= 2;
      if (!canStillBet) {
        this.runOut();
        return;
      }
      this.dealStreet();
      from = (this.button + 1) % this.players.length;
    }
  }

  private dealStreet(): void {
    const next = NEXT_STREET[this.phase as Street];
    if (!next) throw new Error('No street after the river');
    this.draw(); // burn
    const cards = next === 'flop' ? [this.draw(), this.draw(), this.draw()] : [this.draw()];
    this.board.push(...cards);
    this.phase = next;
    this.currentBet = 0;
    this.minRaise = this.bigBlind;
    for (const p of this.players) {
      p.committedStreet = 0;
      p.hasActed = false;
      p.actedAtBet = 0;
    }
    this.emit({ type: 'street', street: next, cards, board: this.board.slice() });
  }

  private runOut(): void {
    const live = this.players.filter((p) => !p.folded);
    for (const p of live) p.revealed = true;
    this.emit({ type: 'all-in-runout', hands: live.map((p) => ({ seat: p.seat, cards: p.hole.slice() })) });
    while (this.board.length < 5) this.dealStreet();
    this.showdown();
  }

  private showdown(): void {
    const live = this.players.filter((p) => !p.folded);
    for (const p of live) p.revealed = true;
    this.emit({
      type: 'showdown',
      hands: live.map((p) => {
        const score = evaluate([...p.hole, ...this.board]);
        return { seat: p.seat, cards: p.hole.slice(), score, description: describeScore(score) };
      }),
    });
    this.settle(true);
  }

  /** Clockwise from the first seat left of the button: who gets odd chips first. */
  private seatOrderFromButton(seats: readonly number[]): number[] {
    const n = this.players.length;
    return [...seats].sort((a, b) => ((a - this.button - 1 + n) % n) - ((b - this.button - 1 + n) % n));
  }

  private settle(showdown: boolean): void {
    this.toAct = null;
    const { pots, uncalled } = buildPots(
      this.players.map((p) => p.committedTotal),
      this.players.map((p) => p.folded),
    );
    if (uncalled) {
      this.player(uncalled.seat).stack += uncalled.amount;
      this.emit({ type: 'uncalled-returned', seat: uncalled.seat, amount: uncalled.amount });
    }

    const scores = new Map<number, number>();
    if (showdown) {
      for (const p of this.players) if (!p.folded) scores.set(p.seat, evaluate([...p.hole, ...this.board]));
    }

    pots.forEach((pot, potIndex) => {
      let winners: number[];
      let description: string | null = null;
      const contested = showdown && pot.eligible.length > 1;
      if (!contested) {
        winners = pot.eligible.slice();
      } else {
        const best = Math.max(...pot.eligible.map((s) => scores.get(s)!));
        winners = pot.eligible.filter((s) => scores.get(s) === best);
        const losers = pot.eligible.map((s) => scores.get(s)!).filter((sc) => sc < best);
        description = describeAgainst(best, losers);
      }
      winners = this.seatOrderFromButton(winners);
      const base = Math.floor(pot.amount / winners.length);
      let oddChips = pot.amount - base * winners.length;
      const shares = winners.map(() => base + (oddChips-- > 0 ? 1 : 0));
      winners.forEach((seat, i) => {
        this.player(seat).stack += shares[i]!;
      });
      this.emit({
        type: 'pot-awarded',
        potIndex,
        amount: pot.amount,
        eligible: pot.eligible.slice(),
        winners,
        shares,
        byShowdown: contested,
        description,
      });
    });

    for (const p of this.players) p.committedStreet = 0;
    const stacks = this.players.map((p) => p.stack);
    this.emit({ type: 'hand-end', stacks: stacks.slice() });
    this.result = {
      stacks,
      net: stacks.map((s, i) => s - this.startingStacks[i]!),
      wentToShowdown: showdown,
    };
    this.phase = 'complete';
  }
}
