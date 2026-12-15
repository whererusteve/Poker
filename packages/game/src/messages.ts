import type { Action, Card, FairnessRecord, HandEvent, LegalActions } from '@poker/engine';
import type { Contestant, DisplayState } from './display';

/**
 * The messages between the dealer and the players' screens.
 *
 * In single-player they pass straight from one object to another. Online,
 * the very same messages travel over the network. So the solo game and the
 * online game run the same code, and the solo tests cover both.
 *
 * Some messages go to the whole table and some to one seat only. The one-seat
 * messages are the private ones: your hole cards, and the buttons you can
 * press when it's your turn. Nothing private ever goes to the whole table.
 */

/** One hand's deal, revealed: the seeds, and the cards in the order they came off the deck. */
export interface RevealedHand {
  handNumber: number;
  handId: string;
  fairness: FairnessRecord;
  dealt: Card[];
}

export type TableMsg =
  /** A new hand. `tableSeats` maps each seat in the hand to its table seat. */
  | { t: 'hand'; handNumber: number; handId: string; tableSeats: number[]; commitment: string | null; blindsUp: boolean }
  /** Private: your two cards for this hand. */
  | { t: 'cards'; cards: Card[] }
  /** Something happened in the hand (a bet, a card, a pot paid). Public. */
  | { t: 'event'; e: HandEvent }
  /** Whose turn it is (a table seat), or nobody's. */
  | { t: 'turn'; seat: number | null }
  /** Private: it's your turn. `ms` is how long until the clock acts for you. */
  | { t: 'prompt'; legal: LegalActions; ms: number | null }
  /** Someone sat down in the middle of the game. They're dealt in from the next hand, posting a big blind. */
  | { t: 'seated'; seat: number; contestant: Contestant; stack: number }
  /** A bot says something. */
  | { t: 'bubble'; seat: number; text: string }
  /** Seeds revealed, so every screen can check every deal for itself. */
  | { t: 'reveal'; hands: RevealedHand[] }
  /** A player is out of chips, finishing in `place`. `by` is who won their last chips. */
  | { t: 'out'; seat: number; place: number; by: number | null }
  /** The match is over. */
  | { t: 'over'; winner: number | null };

/** Who a message is for: the whole table, or one table seat. */
export type Audience = 'all' | number;

/** Anything a match screen can be driven by: the solo game or an online table. */
export interface MatchController {
  subscribe(fn: () => void): () => void;
  getState(): DisplayState;
  /** Your move. Returns a message if it isn't allowed. */
  act(action: Action): string | null;
}
