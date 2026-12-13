/**
 * Splitting the chips in the middle into a main pot and side pots.
 *
 * Every player's total contribution for the hand is sliced into layers at each
 * distinct contribution level. A layer can only be won by players who are
 * still in the hand and put in at least that much. Folded players' chips
 * stay in the pots, but folded players can't win them.
 */

export interface Pot {
  amount: number;
  /** Seats that can win this pot, in seat order. */
  eligible: number[];
}

export interface PotBreakdown {
  /** Main pot first, then side pots. */
  pots: Pot[];
  /** Chips nobody else matched, which go straight back to the bettor. */
  uncalled: { seat: number; amount: number } | null;
}

export function buildPots(contributions: readonly number[], folded: readonly boolean[]): PotBreakdown {
  const n = contributions.length;
  const levels = [...new Set(contributions.filter((c) => c > 0))].sort((a, b) => a - b);

  const layers: { amount: number; eligible: number[]; contributors: number[] }[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    const contributors: number[] = [];
    const eligible: number[] = [];
    for (let seat = 0; seat < n; seat++) {
      const c = contributions[seat]!;
      const add = Math.min(c, level) - Math.min(c, prev);
      if (add > 0) {
        amount += add;
        contributors.push(seat);
      }
      if (!folded[seat] && c >= level) eligible.push(seat);
    }
    layers.push({ amount, eligible, contributors });
    prev = level;
  }

  // The top layer, if only one live player paid into it, was never called.
  let uncalled: PotBreakdown['uncalled'] = null;
  const top = layers[layers.length - 1];
  if (top && top.contributors.length === 1 && !folded[top.contributors[0]!]) {
    uncalled = { seat: top.contributors[0]!, amount: top.amount };
    layers.pop();
  }

  // A layer nobody live can win (only possible from folded money above every live
  // player) joins the nearest layer below it that someone can win.
  const pots: Pot[] = [];
  let orphan = 0;
  for (const layer of layers) {
    if (layer.eligible.length === 0) {
      if (pots.length > 0) pots[pots.length - 1]!.amount += layer.amount;
      else orphan += layer.amount;
      continue;
    }
    const last = pots[pots.length - 1];
    if (last && sameSeats(last.eligible, layer.eligible)) {
      last.amount += layer.amount;
    } else {
      pots.push({ amount: layer.amount + orphan, eligible: layer.eligible });
    }
    orphan = 0;
  }
  if (orphan > 0) {
    // Only reachable if every contributor folded, which a finished hand can't have.
    throw new Error('Chips in the pot with no player able to win them');
  }

  return { pots, uncalled };
}

function sameSeats(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}
