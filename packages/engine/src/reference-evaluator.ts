import { rankOf, suitOf, type Card } from './cards';

/**
 * A deliberately slow, obvious hand evaluator, written a completely different
 * way from the fast one: try every 5-card subset, sort, count, compare.
 *
 * It exists only to check the fast evaluator. If two independent methods agree
 * on millions of random hands, a bug would have to be in both, in the same way.
 */
export function referenceEvaluate(cards: readonly Card[]): number {
  if (cards.length < 5 || cards.length > 7) throw new RangeError('5 to 7 cards');
  let best = -1;
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const s = scoreFive([cards[a]!, cards[b]!, cards[c]!, cards[d]!, cards[e]!]);
            if (s > best) best = s;
          }
  return best;
}

function scoreFive(cards: Card[]): number {
  const ranks = cards.map(rankOf).sort((x, y) => y - x);
  const isFlush = cards.every((c) => suitOf(c) === suitOf(cards[0]!));

  const distinct = [...new Set(ranks)];
  let straightHigh = -1;
  if (distinct.length === 5) {
    if (distinct[0]! - distinct[4]! === 4) straightHigh = distinct[0]!;
    else if (distinct.join(',') === '12,3,2,1,0') straightHigh = 3; // A-2-3-4-5
  }

  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((x, y) => y[1] - x[1] || y[0] - x[0]);
  const shape = groups.map((g) => g[1]).join('');
  const byGroup = groups.map((g) => g[0]);

  let category: number;
  let order: number[];
  if (straightHigh >= 0 && isFlush) [category, order] = [8, [straightHigh]];
  else if (shape === '41') [category, order] = [7, byGroup];
  else if (shape === '32') [category, order] = [6, byGroup];
  else if (isFlush) [category, order] = [5, ranks];
  else if (straightHigh >= 0) [category, order] = [4, [straightHigh]];
  else if (shape === '311') [category, order] = [3, byGroup];
  else if (shape === '221') [category, order] = [2, byGroup];
  else if (shape === '2111') [category, order] = [1, byGroup];
  else [category, order] = [0, ranks];

  let packed = 0;
  for (let i = 0; i < 5; i++) packed = packed * 16 + (order[i] ?? 0);
  return category * 2 ** 20 + packed;
}
