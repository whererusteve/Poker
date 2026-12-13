import { describe, expect, it } from 'vitest';
import { exhaustiveSevenCardCounts, SEVEN_CARD_EXPECTED } from '../src/exhaustive';

describe('exhaustive 7-card check', () => {
  it('reproduces the exact count of every category across all 133,784,560 hands', () => {
    const counts = exhaustiveSevenCardCounts();
    expect(counts.reduce((a, b) => a + b, 0)).toBe(133_784_560);
    expect(counts).toEqual(SEVEN_CARD_EXPECTED.map((e) => e.count));
  });
});
