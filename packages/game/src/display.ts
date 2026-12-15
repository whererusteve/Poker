import type { Card, FairnessRecord, HandEvent, LegalActions } from '@poker/engine';
import type { BotProfile } from './content';

/**
 * What one player's screen shows, built up one engine event at a time.
 * Every player at a table has their own copy, seen from their own seat.
 *
 * The engine settles a hand instantly: when the last player calls all in, it
 * deals the flop, turn and river and pays the pot in a single step. The table
 * on screen needs to play that out with drama, card by card. So the controller
 * feeds events into `applyEvent` one at a time, with pauses in between, and the
 * screen draws whatever state that produces.
 *
 * Nothing here ever holds an opponent's hidden cards. Their cards appear only
 * when an event turns them face up (a showdown or an all-in runout).
 */

export interface Contestant {
  /** The bot's personality, or null for a person. */
  profile: BotProfile | null;
  name: string;
}

export type ActionKind = 'blind' | 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';

export interface DisplaySeat {
  index: number;
  name: string;
  /** This seat is the person looking at the screen. */
  isMe: boolean;
  isBot: boolean;
  /** A person who has lost their connection. The dealer checks or folds for them. */
  away: boolean;
  profile: BotProfile | null;
  stack: number;
  bet: number;
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  /** Face-up cards this screen is allowed to show. */
  cards: Card[] | null;
  /** Holding cards (shown face down when `cards` is null). */
  hasCards: boolean;
  action: { kind: ActionKind; label: string } | null;
  handLabel: string | null;
  winner: boolean;
  won: number;
  busted: boolean;
  /** Sat down mid-game and waiting for the next hand. */
  joining: boolean;
  equity: number | null;
  bubble: { id: number; text: string } | null;
}

export interface Banner {
  id: number;
  kind: 'all-in' | 'win' | 'split' | 'level' | 'knockout';
  text: string;
  sub?: string;
}

/** One finished hand in the deal checker. */
export interface VerifiedHand {
  handNumber: number;
  handId: string;
  summary: string;
  /** The fingerprint this screen was shown before the hand. */
  commitment: string | null;
  /** Null until the dealer reveals the seeds: straight away in single-player, at the end of an online match. */
  reveal: RevealCheck | null;
}

export interface RevealCheck {
  fairness: FairnessRecord;
  dealt: Card[];
  ok: boolean;
  /**
   * Each thing this screen checked for itself, in plain words. A `note` is
   * something worth knowing that isn't a pass or a fail.
   */
  checks: { label: string; ok: boolean; note?: boolean }[];
}

export interface Prompt {
  legal: LegalActions;
  startedAt: number;
  deadline: number | null;
}

export interface MatchResult {
  outcome: 'win' | 'lose';
  place: number;
  of: number;
  hands: number;
  biggestPot: number;
  knockedOutBy: string | null;
}

export interface DisplayState {
  /** 'out': you're out of chips but the table plays on (online). */
  status: 'playing' | 'out' | 'match-over';
  handNumber: number;
  handId: string | null;
  smallBlind: number;
  bigBlind: number;
  seats: DisplaySeat[];
  board: Card[];
  pot: number;
  button: number | null;
  toAct: number | null;
  street: 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | null;
  prompt: Prompt | null;
  runout: boolean;
  banner: Banner | null;
  shake: number;
  log: { id: number; text: string }[];
  commitment: string | null;
  history: VerifiedHand[];
  result: MatchResult | null;
  /** Finishing places so far, best first once the match is over. */
  standings: { seat: number; place: number }[];
  biggestPotWon: number;
}

/** A seat as it looks before its first hand. */
export function newSeat(index: number, c: Contestant, stack: number, isMe: boolean): DisplaySeat {
  return {
    index,
    name: c.name,
    isMe,
    isBot: c.profile !== null,
    away: false,
    profile: c.profile,
    stack,
    bet: 0,
    inHand: false,
    folded: false,
    allIn: false,
    cards: null,
    hasCards: false,
    action: null,
    handLabel: null,
    winner: false,
    won: 0,
    busted: false,
    joining: false,
    equity: null,
    bubble: null,
  };
}

/** `me` is the viewer's seat, or -1 to watch. */
export function initialState(contestants: readonly Contestant[], stack: number, me: number): DisplayState {
  return {
    status: 'playing',
    handNumber: 0,
    handId: null,
    smallBlind: 0,
    bigBlind: 0,
    seats: contestants.map((c, index) => newSeat(index, c, stack, index === me)),
    board: [],
    pot: 0,
    button: null,
    toAct: null,
    street: null,
    prompt: null,
    runout: false,
    banner: null,
    shake: 0,
    log: [],
    commitment: null,
    history: [],
    result: null,
    standings: [],
    biggestPotWon: 0,
  };
}

/** What the reducer needs to know about the current hand beyond the event itself. */
export interface HandContext {
  /** Table seat for each seat in the hand. */
  tableSeats: readonly number[];
  /** Your two cards, if you were dealt in. Never anyone else's. */
  myCards: Card[] | null;
  /** Your table seat, or -1 when watching. */
  mySeat: number;
  nextId: () => number;
}

const fmt = (n: number) => n.toLocaleString('en-US');

function clone(state: DisplayState): DisplayState {
  return { ...state, seats: state.seats.map((s) => ({ ...s })), board: state.board.slice(), log: state.log };
}

function gatherBets(s: DisplayState): void {
  for (const seat of s.seats) {
    s.pot += seat.bet;
    seat.bet = 0;
  }
}

function addLog(s: DisplayState, ctx: HandContext, text: string): void {
  s.log = [...s.log.slice(-79), { id: ctx.nextId(), text }];
}

/** "You call" / "The Rock calls": the verb has to agree with the player. */
function says(seat: DisplaySeat, botVerb: string, youVerb: string): string {
  return seat.isMe ? `You ${youVerb}` : `${seat.name} ${botVerb}`;
}

export function applyEvent(prev: DisplayState, e: HandEvent, ctx: HandContext): DisplayState {
  const s = clone(prev);
  const seatOf = (handSeat: number) => s.seats[ctx.tableSeats[handSeat]!]!;

  switch (e.type) {
    case 'hand-start': {
      s.handId = e.handId;
      s.smallBlind = e.smallBlind;
      s.bigBlind = e.bigBlind;
      s.board = [];
      s.pot = 0;
      s.street = 'preflop';
      s.runout = false;
      s.banner = null;
      s.prompt = null;
      s.toAct = null;
      s.button = ctx.tableSeats[e.button] ?? null;
      for (const seat of s.seats) {
        Object.assign(seat, {
          bet: 0,
          inHand: false,
          folded: false,
          allIn: false,
          cards: null,
          hasCards: false,
          action: null,
          handLabel: null,
          winner: false,
          won: 0,
          equity: null,
        });
      }
      e.stacks.forEach((stack, handSeat) => {
        const seat = seatOf(handSeat);
        seat.stack = stack;
        seat.inHand = true;
        seat.joining = false;
      });
      addLog(s, ctx, `Hand ${s.handNumber} · blinds ${fmt(e.smallBlind)}/${fmt(e.bigBlind)}`);
      break;
    }
    case 'blind': {
      const seat = seatOf(e.seat);
      seat.stack -= e.amount;
      seat.bet += e.amount;
      seat.allIn = e.allIn;
      seat.action = { kind: 'blind', label: e.blind === 'small' ? 'SB' : e.blind === 'big' ? 'BB' : 'POST' };
      const what = e.blind === 'post' ? `a big blind to join, ${fmt(e.amount)}` : `the ${e.blind} blind, ${fmt(e.amount)}`;
      addLog(s, ctx, says(seat, `posts ${what}`, `post ${what}`));
      break;
    }
    case 'hole-cards-dealt': {
      for (const seat of s.seats) if (seat.inHand) seat.hasCards = true;
      const me = s.seats[ctx.mySeat];
      if (me && me.inHand && ctx.myCards) me.cards = ctx.myCards.slice();
      break;
    }
    case 'action': {
      const seat = seatOf(e.seat);
      s.toAct = null; // nobody is "thinking" until the next player is asked
      seat.stack -= e.amount;
      seat.bet = e.to;
      seat.allIn = e.allIn;
      let kind: ActionKind = e.action;
      let label: string;
      let line: string;
      switch (e.action) {
        case 'fold':
          seat.folded = true;
          seat.hasCards = false;
          if (!seat.isMe) seat.cards = null;
          label = 'FOLD';
          line = says(seat, 'folds', 'fold');
          break;
        case 'check':
          label = 'CHECK';
          line = says(seat, 'checks', 'check');
          break;
        case 'call':
          label = 'CALL'; // the chips in front of the seat show the total
          line = says(seat, `calls ${fmt(e.amount)}`, `call ${fmt(e.amount)}`);
          break;
        case 'bet':
          label = `BET ${fmt(e.to)}`;
          line = says(seat, `bets ${fmt(e.to)}`, `bet ${fmt(e.to)}`);
          break;
        default:
          label = `RAISE ${fmt(e.to)}`;
          line = says(seat, `raises to ${fmt(e.to)}`, `raise to ${fmt(e.to)}`);
      }
      if (e.allIn) {
        kind = 'allin';
        label = 'ALL IN';
        line += ', all in';
        s.banner = { id: ctx.nextId(), kind: 'all-in', text: 'ALL IN!', sub: seat.isMe ? 'You' : seat.name };
        s.shake++;
      }
      seat.action = { kind, label };
      addLog(s, ctx, line);
      break;
    }
    case 'street': {
      gatherBets(s);
      s.board = e.board.slice();
      s.street = e.street;
      for (const seat of s.seats) if (seat.action && seat.action.kind !== 'allin') seat.action = null;
      addLog(s, ctx, `${e.street[0]!.toUpperCase()}${e.street.slice(1)}: ${describeCards(e.board)}`);
      break;
    }
    case 'all-in-runout': {
      gatherBets(s);
      s.runout = true;
      for (const h of e.hands) {
        const seat = seatOf(h.seat);
        seat.cards = h.cards.slice();
      }
      addLog(s, ctx, `Cards up: ${e.hands.map((h) => `${nameOf(seatOf(h.seat))} ${describeCards(h.cards)}`).join(', ')}`);
      break;
    }
    case 'uncalled-returned': {
      const seat = seatOf(e.seat);
      // In an all-in runout the bets were already swept into the pot, so the refund comes back out of it.
      const fromBet = Math.min(seat.bet, e.amount);
      seat.bet -= fromBet;
      s.pot -= e.amount - fromBet;
      seat.stack += e.amount;
      addLog(s, ctx, `${fmt(e.amount)} uncalled goes back to ${seat.isMe ? 'you' : seat.name}`);
      break;
    }
    case 'showdown': {
      gatherBets(s);
      s.street = 'showdown';
      for (const h of e.hands) {
        const seat = seatOf(h.seat);
        seat.cards = h.cards.slice();
        seat.handLabel = h.description;
        seat.equity = null;
        addLog(s, ctx, `${nameOf(seat)} shows ${describeCards(h.cards)}: ${h.description}`);
      }
      break;
    }
    case 'pot-awarded': {
      gatherBets(s);
      s.pot -= e.amount;
      const winners = e.winners.map(seatOf);
      winners.forEach((w, i) => {
        w.stack += e.shares[i]!;
        w.winner = true;
        w.won += e.shares[i]!;
      });
      const potName = e.potIndex === 0 ? 'the pot' : `side pot ${e.potIndex}`;
      const how = e.description ? ` with ${e.description}` : '';
      if (winners.length === 1) {
        const w = winners[0]!;
        addLog(s, ctx, `${says(w, 'wins', 'win')} ${potName}, ${fmt(e.amount)}${how}`);
        if (e.potIndex === 0) {
          s.banner = { id: ctx.nextId(), kind: 'win', text: w.isMe ? 'YOU WIN' : `${w.profile?.ringName ?? w.name}`, sub: e.description ?? `${fmt(e.amount)} chips` };
        }
      } else {
        const names = winners.map((w) => (w.isMe ? 'You' : w.name));
        addLog(s, ctx, `${names.join(' and ')} split ${potName}, ${fmt(e.amount)}${how}`);
        if (e.potIndex === 0) s.banner = { id: ctx.nextId(), kind: 'split', text: 'SPLIT POT', sub: e.description ?? '' };
      }
      const me = s.seats[ctx.mySeat];
      if (me && winners.includes(me)) s.biggestPotWon = Math.max(s.biggestPotWon, e.amount);
      break;
    }
    case 'hand-end': {
      e.stacks.forEach((stack, handSeat) => {
        seatOf(handSeat).stack = stack;
      });
      s.pot = 0;
      s.toAct = null;
      s.prompt = null;
      for (const seat of s.seats) {
        seat.bet = 0;
        if (seat.stack === 0 && seat.inHand && !seat.busted) {
          seat.busted = true;
          addLog(s, ctx, seat.isMe ? 'You are out of chips' : `${seat.name} is out`);
        }
      }
      break;
    }
  }
  return s;
}

function nameOf(seat: DisplaySeat): string {
  return seat.isMe ? 'You' : seat.name;
}

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['♣', '♦', '♥', '♠'];
export function cardLabel(card: Card): { rank: string; suit: string; suitIndex: number } {
  return { rank: RANKS[card >> 2]!, suit: SUITS[card & 3]!, suitIndex: card & 3 };
}
export function describeCards(cards: readonly Card[]): string {
  return cards.map((c) => {
    const l = cardLabel(c);
    return `${l.rank}${l.suit}`;
  }).join(' ');
}
