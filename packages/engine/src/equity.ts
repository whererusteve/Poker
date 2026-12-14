import { rankOf, suitOf, type Card } from './cards';
import { evaluateMasks } from './evaluator';

/**
 * Exact win chances for hands that are all in, the way TV poker shows them.
 *
 * Deals out every possible rest-of-board and counts who wins each one. No
 * sampling, so the numbers are exact. Before the flop with two players that is
 * 1,712,304 boards, which takes a fraction of a second.
 *
 * Only cards that are face up go in: the players' hands and the board. Folded
 * cards nobody has seen stay in the unknown deck, just as a viewer would count.
 */
export interface EquityResult {
  /** Share of boards each player wins outright. */
  win: number[];
  /** Share of boards each player splits. */
  tie: number[];
  /** Expected share of the pot: wins plus split shares. Sums to 1. */
  equity: number[];
  /** How many boards were dealt out. */
  boards: number;
}

export function exactEquity(hands: readonly (readonly Card[])[], board: readonly Card[], dead: readonly Card[] = []): EquityResult {
  const n = hands.length;
  if (n < 2) throw new RangeError('Need at least two hands');
  if (board.length > 5 || board.length === 1 || board.length === 2) throw new RangeError('Board must have 0, 3, 4 or 5 cards');
  const used = new Set<Card>();
  for (const c of [...hands.flat(), ...board, ...dead]) {
    if (used.has(c)) throw new Error(`Card ${c} appears twice`);
    used.add(c);
  }
  for (const h of hands) if (h.length !== 2) throw new RangeError('Each hand needs two cards');

  const base = hands.map((h) => {
    const m = [0, 0, 0, 0];
    for (const c of [...h, ...board]) m[suitOf(c)]! |= 1 << rankOf(c);
    return m;
  });
  const rest: Card[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
  const need = 5 - board.length;

  const wins = new Array<number>(n).fill(0);
  const ties = new Array<number>(n).fill(0);
  const share = new Array<number>(n).fill(0);
  const scores = new Array<number>(n).fill(0);
  const extra = [0, 0, 0, 0];
  let boards = 0;

  const settle = () => {
    let best = -1;
    let count = 0;
    for (let p = 0; p < n; p++) {
      const m = base[p]!;
      const s = evaluateMasks(m[0]! | extra[0]!, m[1]! | extra[1]!, m[2]! | extra[2]!, m[3]! | extra[3]!);
      scores[p] = s;
      if (s > best) {
        best = s;
        count = 1;
      } else if (s === best) count++;
    }
    for (let p = 0; p < n; p++) {
      if (scores[p] !== best) continue;
      if (count === 1) wins[p]!++;
      else ties[p]!++;
      share[p]! += 1 / count;
    }
    boards++;
  };

  // Walk every combination of `need` cards from `rest`.
  const pick = (start: number, left: number) => {
    if (left === 0) {
      settle();
      return;
    }
    for (let i = start; i <= rest.length - left; i++) {
      const c = rest[i]!;
      const bit = 1 << rankOf(c);
      const s = suitOf(c);
      extra[s]! |= bit;
      pick(i + 1, left - 1);
      extra[s]! &= ~bit;
    }
  };
  pick(0, need);

  return {
    win: wins.map((w) => w / boards),
    tie: ties.map((t) => t / boards),
    equity: share.map((s) => s / boards),
    boards,
  };
}
