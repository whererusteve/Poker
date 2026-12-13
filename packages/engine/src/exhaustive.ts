import { evaluateMasks } from './evaluator';

/**
 * The gold-standard evaluator check: score every possible 7-card hand
 * (52 choose 7 = 133,784,560 of them) and count each category. The totals are
 * known exactly from combinatorics, so the evaluator must match to the last hand.
 */

export const SEVEN_CARD_EXPECTED = [
  { name: 'High card', count: 23_294_460 },
  { name: 'Pair', count: 58_627_800 },
  { name: 'Two pair', count: 31_433_400 },
  { name: 'Three of a kind', count: 6_461_620 },
  { name: 'Straight', count: 6_180_020 },
  { name: 'Flush', count: 4_047_644 },
  { name: 'Full house', count: 3_473_184 },
  { name: 'Four of a kind', count: 224_848 },
  { name: 'Straight flush (not royal)', count: 37_260 },
  { name: 'Royal flush', count: 4_324 },
] as const;

/** Counts per category, royal flushes split out as index 9. Takes several seconds. */
export function exhaustiveSevenCardCounts(): number[] {
  const counts = new Array<number>(10).fill(0);
  const m = [0, 0, 0, 0];
  for (let a = 0; a < 52; a++) {
    const ma = 1 << (a >> 2), sa = a & 3;
    for (let b = a + 1; b < 52; b++) {
      const mb = 1 << (b >> 2), sb = b & 3;
      for (let c = b + 1; c < 52; c++) {
        const mc = 1 << (c >> 2), sc = c & 3;
        for (let d = c + 1; d < 52; d++) {
          const md = 1 << (d >> 2), sd = d & 3;
          for (let e = d + 1; e < 52; e++) {
            const me = 1 << (e >> 2), se = e & 3;
            for (let f = e + 1; f < 52; f++) {
              const mf = 1 << (f >> 2), sf = f & 3;
              for (let g = f + 1; g < 52; g++) {
                m[0] = m[1] = m[2] = m[3] = 0;
                m[sa]! |= ma;
                m[sb]! |= mb;
                m[sc]! |= mc;
                m[sd]! |= md;
                m[se]! |= me;
                m[sf]! |= mf;
                m[g & 3]! |= 1 << (g >> 2);
                const s = evaluateMasks(m[0]!, m[1]!, m[2]!, m[3]!);
                const cat = s >>> 20;
                counts[cat === 8 && ((s >>> 16) & 0xf) === 12 ? 9 : cat]!++;
              }
            }
          }
        }
      }
    }
  }
  return counts;
}
