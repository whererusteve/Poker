/**
 * Small statistics toolkit for the fairness checks: chi-square tests and the
 * maths behind their p-values. No dependencies, so it can also run in the
 * browser for the Shuffle Lab.
 *
 * Plain-English: a chi-square test asks "if the shuffle were perfectly fair,
 * how surprising would counts this lopsided be?" The p-value is that
 * surprise, as a probability. A fair shuffle gives p-values spread evenly
 * between 0 and 1. A biased one gives p-values crushed toward 0.
 */

/** ln Γ(x), Lanczos approximation (accurate to ~1e-14 for x > 0). */
export function logGamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0]!;
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i]! / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularized upper incomplete gamma function Q(a, x). */
export function gammaQ(a: number, x: number): number {
  if (x < 0 || a <= 0) throw new RangeError('gammaQ needs a > 0 and x >= 0');
  if (x === 0) return 1;
  const lnPrefix = -x + a * Math.log(x) - logGamma(a);
  if (x < a + 1) {
    // Series for P(a, x), then Q = 1 - P.
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 10_000; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return 1 - sum * Math.exp(lnPrefix);
  }
  // Continued fraction for Q(a, x) (modified Lentz).
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10_000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return Math.exp(lnPrefix) * h;
}

/** P(χ² ≥ statistic) for the given degrees of freedom. */
export function chiSquarePValue(statistic: number, degreesOfFreedom: number): number {
  return gammaQ(degreesOfFreedom / 2, statistic / 2);
}

export interface ChiSquareResult {
  statistic: number;
  degreesOfFreedom: number;
  pValue: number;
}

/** Goodness of fit of observed counts against equal expected counts. */
export function chiSquareUniform(counts: ArrayLike<number>): ChiSquareResult {
  let total = 0;
  for (let i = 0; i < counts.length; i++) total += counts[i]!;
  const expected = total / counts.length;
  let statistic = 0;
  for (let i = 0; i < counts.length; i++) {
    const d = counts[i]! - expected;
    statistic += (d * d) / expected;
  }
  const degreesOfFreedom = counts.length - 1;
  return { statistic, degreesOfFreedom, pValue: chiSquarePValue(statistic, degreesOfFreedom) };
}

/**
 * Card-position test for a shuffle. `table[card * 52 + position]` counts how
 * often each card landed in each position. Under a fair shuffle every cell
 * expects N/52.
 *
 * Each row (and each column) sums to N, so the free cells are 51 × 51.
 */
export function chiSquarePositionTable(table: ArrayLike<number>, n = 52): ChiSquareResult & {
  worstCard: { card: number; pValue: number };
} {
  let total = 0;
  for (let i = 0; i < n; i++) total += table[i]!; // row 0 sums to the number of shuffles
  const expected = total / n;
  let statistic = 0;
  let worst = { card: -1, pValue: 1 };
  for (let card = 0; card < n; card++) {
    let rowStat = 0;
    for (let pos = 0; pos < n; pos++) {
      const d = table[card * n + pos]! - expected;
      rowStat += (d * d) / expected;
    }
    statistic += rowStat;
    const p = chiSquarePValue(rowStat, n - 1);
    if (p < worst.pValue) worst = { card, pValue: p };
  }
  const degreesOfFreedom = (n - 1) * (n - 1);
  return {
    statistic,
    degreesOfFreedom,
    pValue: chiSquarePValue(statistic, degreesOfFreedom),
    worstCard: worst,
  };
}

/** How many standard errors an observed proportion sits from the expected one. */
export function proportionZScore(hits: number, trials: number, expected: number): number {
  const sd = Math.sqrt((expected * (1 - expected)) / trials);
  return (hits / trials - expected) / sd;
}
