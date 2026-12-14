import { rankOf, suitOf, type Card } from '../cards';
import { evaluateMasks } from '../evaluator';
import type { Action, LegalActions, SeatView } from '../hand';
import { randomInt, type RandomSource } from '../random';
import { chenScore, simpleBotAction, type BotStyle } from './simple';

/**
 * A stronger opponent for the later Arcade Ladder bosses.
 *
 * Like every bot it only gets a SeatView: its own cards and what's on the
 * table. It plays better by thinking harder, never by seeing more:
 *
 * - After the flop it estimates its chance of winning by dealing out a few
 *   hundred random hands to its opponents and random boards (a "Monte Carlo"
 *   estimate), then weighs that against the price of calling.
 * - Before the flop it thinks about position, and when the stacks get short
 *   it switches to the all-in-or-fold play that decides most Sit & Gos.
 *
 * `skill` runs from 0 to 1. Below 0.35 the bot plays like the simple bot.
 * Higher skill means more samples and less noise in its judgement.
 */
export interface Personality extends BotStyle {
  skill: number;
}

/** Chance of winning (ties split) against `opponents` random hands. Uses only known cards. */
export function monteCarloEquity(
  hole: readonly Card[],
  board: readonly Card[],
  opponents: number,
  rng: RandomSource,
  samples: number,
): number {
  const known = new Set<Card>([...hole, ...board]);
  const unknown: Card[] = [];
  for (let c = 0; c < 52; c++) if (!known.has(c)) unknown.push(c);
  const need = 5 - board.length;
  const draw = need + opponents * 2;

  const mine = [0, 0, 0, 0];
  for (const c of [...hole, ...board]) mine[suitOf(c)]! |= 1 << rankOf(c);
  const boardMask = [0, 0, 0, 0];
  for (const c of board) boardMask[suitOf(c)]! |= 1 << rankOf(c);

  let share = 0;
  const deck = unknown.slice();
  for (let s = 0; s < samples; s++) {
    // Partial Fisher-Yates: shuffle just the cards we need to the front.
    for (let i = 0; i < draw; i++) {
      const j = i + randomInt(rng, deck.length - i);
      const t = deck[i]!;
      deck[i] = deck[j]!;
      deck[j] = t;
    }
    const runout = [0, 0, 0, 0];
    for (let i = 0; i < need; i++) runout[suitOf(deck[i]!)]! |= 1 << rankOf(deck[i]!);
    const me = evaluateMasks(mine[0]! | runout[0]!, mine[1]! | runout[1]!, mine[2]! | runout[2]!, mine[3]! | runout[3]!);
    let best = me;
    let tiedWithMe = 1;
    let beaten = false;
    for (let o = 0; o < opponents; o++) {
      const a = deck[need + o * 2]!;
      const b = deck[need + o * 2 + 1]!;
      const m = [boardMask[0]! | runout[0]!, boardMask[1]! | runout[1]!, boardMask[2]! | runout[2]!, boardMask[3]! | runout[3]!];
      m[suitOf(a)]! |= 1 << rankOf(a);
      m[suitOf(b)]! |= 1 << rankOf(b);
      const score = evaluateMasks(m[0]!, m[1]!, m[2]!, m[3]!);
      if (score > best) {
        best = score;
        beaten = true;
      } else if (score === best && !beaten) tiedWithMe++;
    }
    if (!beaten) share += 1 / tiedWithMe;
  }
  return share / samples;
}

const uniform = (rng: RandomSource): number => randomInt(rng, 1_000_000) / 1_000_000;
const chance = (rng: RandomSource, p: number): boolean => uniform(rng) < p;

function betTo(view: SeatView, legal: LegalActions, potFraction: number): Action {
  const pot = view.pot + legal.toCall;
  const wanted = view.currentBet + Math.round(pot * potFraction);
  const to = Math.min(legal.maxTo, Math.max(legal.minTo, wanted));
  return { type: legal.aggressiveVerb, to };
}

const checkOrFold = (legal: LegalActions): Action => (legal.canCheck ? { type: 'check' } : { type: 'fold' });
const checkOrCall = (legal: LegalActions): Action => (legal.canCheck ? { type: 'check' } : { type: 'call' });
const shove = (legal: LegalActions): Action => (legal.canBetOrRaise ? { type: 'allIn' } : checkOrCall(legal));

export function skilledBotAction(view: SeatView, rng: RandomSource, p: Personality): Action {
  if (p.skill < 0.35) return simpleBotAction(view, rng, p);
  const legal = view.legal;
  if (!legal) throw new Error('skilledBotAction called when it is not this seat’s turn');

  const me = view.players[view.seat]!;
  const bb = view.bigBlind;
  const live = view.players.filter((x) => !x.folded);
  const opponents = live.length - 1;
  const myChips = me.stack + me.committedStreet;
  const biggestOther = Math.max(0, ...live.filter((x) => x.seat !== view.seat).map((x) => x.stack + x.committedStreet));
  const effectiveBb = Math.min(myChips, biggestOther) / bb;

  if (view.board.length === 0) {
    const chen = chenScore(view.holeCards);
    const n = view.players.length;
    const position = (view.seat - view.button - 1 + n) % n; // 0 = small blind ... n-1 = button
    const late = position >= n - 2 || n <= 3;
    const facingRaise = view.currentBet > bb;

    // Short stack: all in or fold, the standard late-tournament play.
    if (effectiveBb <= 12) {
      if (facingRaise || legal.toCall > bb) {
        const priceBb = legal.toCall / bb;
        const callAt = 8.5 + Math.min(priceBb, 12) * 0.15 - p.looseness * 2;
        return chen >= callAt ? shove(legal) : checkOrFold(legal);
      }
      const shoveAt = 3.5 + effectiveBb * 0.45 - p.looseness * 1.5 - (late ? 1 : 0);
      if (chen >= shoveAt) return shove(legal);
      return checkOrFold(legal);
    }

    if (!facingRaise) {
      const openAt = 8.5 - p.looseness * 3 - (late ? 1.5 : 0);
      if (chen >= openAt && legal.canBetOrRaise) {
        const to = Math.max(legal.minTo, Math.round(bb * (2.5 + p.aggression * 0.5)));
        return { type: legal.aggressiveVerb, to: Math.min(to, legal.maxTo) };
      }
      if (chen >= openAt - 1.5 && legal.toCall <= bb) return checkOrCall(legal);
      return checkOrFold(legal);
    }

    // Facing a raise.
    const priceShare = legal.toCall / Math.max(1, myChips);
    const premium = chen >= 11 - p.aggression;
    if (premium && legal.canBetOrRaise) return betTo(view, legal, 1.0);
    // A big bet (a third of our chips or more, often an all-in we can only
    // call): play a range that tightens with the price, loosens with style.
    if (priceShare >= 0.35) {
      const callAt = 9 + priceShare - p.looseness * 2.5;
      return premium || chen >= callAt ? checkOrCall(legal) : checkOrFold(legal);
    }
    if (late && chance(rng, p.bluff * 0.25) && legal.canBetOrRaise && priceShare < 0.1) return betTo(view, legal, 1.0);
    if (chen >= 8 - p.looseness * 2 && priceShare < 0.2 + p.looseness * 0.15) return checkOrCall(legal);
    return checkOrFold(legal);
  }

  // After the flop: think in chances of winning.
  const samples = Math.round(150 + p.skill * 350);
  let eq = monteCarloEquity(view.holeCards, view.board, Math.max(1, opponents), rng, samples);
  eq += (uniform(rng) - 0.5) * (1 - p.skill) * 0.2;
  const potOdds = legal.toCall / (view.pot + legal.toCall || 1);
  const strong = 0.72 - p.aggression * 0.08;

  if (legal.canCheck) {
    if (eq >= strong && legal.canBetOrRaise) {
      return chance(rng, 0.65 + p.aggression * 0.3) ? betTo(view, legal, 0.55 + p.aggression * 0.3) : { type: 'check' };
    }
    if (eq >= 0.5 && legal.canBetOrRaise && chance(rng, p.aggression * 0.6)) return betTo(view, legal, 0.5);
    if (legal.canBetOrRaise && chance(rng, p.bluff * (1 - eq))) return betTo(view, legal, 0.5);
    return { type: 'check' };
  }

  if (eq >= strong + 0.12 && legal.canBetOrRaise && chance(rng, 0.4 + p.aggression * 0.5)) {
    return betTo(view, legal, 0.8);
  }
  const committed = legal.toCall >= me.stack * 0.6;
  if (eq > potOdds + 0.04 - p.looseness * 0.04 || (committed && eq > potOdds)) return { type: 'call' };
  return { type: 'fold' };
}
