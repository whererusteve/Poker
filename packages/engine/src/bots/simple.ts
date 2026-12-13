import { rankOf, suitOf, type Card } from '../cards';
import { evaluate, HandCategory } from '../evaluator';
import type { Action, LegalActions, SeatView } from '../hand';
import { randomInt, type RandomSource } from '../random';

/**
 * A simple placeholder opponent for the terminal game and for automated play.
 * The Phase 2 arcade bosses will replace it with written personalities.
 *
 * The bot gets a SeatView: its own two cards plus what everyone can see. It
 * has no way to reach the deck or anyone else's cards. Difficulty can only come
 * from decisions, never from information.
 */

export interface BotStyle {
  /** 0 = only premium hands, 1 = plays lots of hands. */
  looseness: number;
  /** 0 = mostly calls, 1 = bets and raises a lot. */
  aggression: number;
  /** Chance of betting with nothing when checked to. */
  bluff: number;
}

export const BOT_STYLES = {
  rock: { looseness: 0.1, aggression: 0.3, bluff: 0.02 },
  shark: { looseness: 0.4, aggression: 0.7, bluff: 0.12 },
  maniac: { looseness: 0.9, aggression: 0.95, bluff: 0.35 },
  station: { looseness: 0.85, aggression: 0.1, bluff: 0.02 },
} as const satisfies Record<string, BotStyle>;

/**
 * Bill Chen's quick preflop score: roughly 20 for aces, down to about 0 for junk.
 * Counts high card, pairs, suitedness and gaps.
 */
export function chenScore(hole: readonly Card[]): number {
  const [a, b] = hole as [Card, Card];
  const hi = Math.max(rankOf(a), rankOf(b));
  const lo = Math.min(rankOf(a), rankOf(b));
  const cardPoints = (r: number): number => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
  let score = cardPoints(hi);
  if (hi === lo) return Math.max(5, Math.ceil(score * 2));
  if (suitOf(a) === suitOf(b)) score += 2;
  const gap = hi - lo - 1;
  score -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (gap <= 1 && hi < 10) score += 1;
  return Math.ceil(score);
}

/** Pair/trips/two-pair already showing on the board, so the bot doesn't fall in love with the board's pair. */
function boardCategory(board: readonly Card[]): number {
  const counts = new Map<number, number>();
  for (const c of board) counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1);
  const groups = [...counts.values()].sort((x, y) => y - x);
  if (groups[0]! >= 3) return HandCategory.Trips;
  if (groups[0] === 2 && groups[1] === 2) return HandCategory.TwoPair;
  if (groups[0] === 2) return HandCategory.Pair;
  return HandCategory.HighCard;
}

function chance(rng: RandomSource, p: number): boolean {
  return randomInt(rng, 1_000_000) < p * 1_000_000;
}

function aggressive(view: SeatView, legal: LegalActions, potFraction: number): Action {
  const pot = view.pot + legal.toCall;
  const wanted = view.currentBet + Math.max(legal.minTo - view.currentBet, Math.round(pot * potFraction));
  const to = Math.min(legal.maxTo, Math.max(legal.minTo, wanted));
  return { type: legal.aggressiveVerb, to };
}

function passive(legal: LegalActions): Action {
  return legal.canCheck ? { type: 'check' } : { type: 'call' };
}

export function simpleBotAction(view: SeatView, rng: RandomSource, style: BotStyle = BOT_STYLES.shark): Action {
  const legal = view.legal;
  if (!legal) throw new Error('simpleBotAction called when it is not this seat’s turn');
  const bb = view.bigBlind;
  const fold: Action = legal.canCheck ? { type: 'check' } : { type: 'fold' };

  if (view.board.length === 0) {
    const chen = chenScore(view.holeCards);
    const raiseAt = 10 - style.aggression * 3;
    const playAt = 8 - style.looseness * 5;
    const priceOk = (limitBb: number): boolean => legal.toCall <= limitBb * bb;
    if (chen >= raiseAt && legal.canBetOrRaise && chance(rng, 0.5 + style.aggression / 2)) {
      return aggressive(view, legal, 0.9);
    }
    if (chen >= raiseAt) return passive(legal);
    if (chen >= playAt) {
      if (legal.canCheck) return { type: 'check' };
      if (priceOk(chen >= 9 ? 15 : 3 + style.looseness * 4)) return { type: 'call' };
    }
    return fold;
  }

  const cat = (evaluate([...view.holeCards, ...view.board]) >>> 20) as number;
  const improved = cat > boardCategory(view.board) || cat >= HandCategory.Straight;
  const potOdds = legal.toCall / (view.pot + legal.toCall || 1);

  if (improved && cat >= HandCategory.TwoPair) {
    if (legal.canBetOrRaise && chance(rng, 0.4 + style.aggression * 0.6)) return aggressive(view, legal, 0.7);
    return passive(legal);
  }
  if (improved && cat === HandCategory.Pair) {
    if (legal.canCheck) {
      return legal.canBetOrRaise && chance(rng, style.aggression * 0.6) ? aggressive(view, legal, 0.5) : { type: 'check' };
    }
    return potOdds <= 0.3 + style.looseness * 0.15 ? { type: 'call' } : fold;
  }
  if (legal.canCheck) {
    return legal.canBetOrRaise && chance(rng, style.bluff) ? aggressive(view, legal, 0.55) : { type: 'check' };
  }
  return potOdds <= 0.12 * style.looseness ? { type: 'call' } : fold;
}
