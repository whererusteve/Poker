import { describe, expect, it } from 'vitest';
import {
  commitTo,
  deckFromSeeds,
  isCompleteDeck,
  newClientSeed,
  newServerSeed,
  provablyFairDeal,
  verifyDeal,
  cardToString,
  FAIRNESS_SCHEME,
} from '../src/index';

const SEED = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';

describe('provably fair dealing', () => {
  it('commits with SHA-256 of the seed bytes (known test vector)', () => {
    expect(commitTo('00'.repeat(32))).toBe('66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925');
  });

  it('makes fresh seeds of the right size', () => {
    expect(newServerSeed()).toMatch(/^[0-9a-f]{64}$/);
    expect(newClientSeed()).toMatch(/^[0-9a-f]{32}$/);
    expect(newServerSeed()).not.toBe(newServerSeed());
  });

  it('re-creates the same complete deck from the same seeds', () => {
    const inputs = { serverSeed: SEED, clientSeeds: ['abcd', 'ef01'], handId: 'table-1' };
    const a = deckFromSeeds(inputs);
    expect(isCompleteDeck(a)).toBe(true);
    expect(deckFromSeeds(inputs)).toEqual(a);
  });

  it('gives a completely different deck if any input changes', () => {
    const base = { serverSeed: SEED, clientSeeds: ['abcd', 'ef01'], handId: 'table-1' };
    const a = deckFromSeeds(base);
    for (const changed of [
      { ...base, serverSeed: SEED.replace(/^00/, '01') },
      { ...base, clientSeeds: ['abcd', 'ef02'] },
      { ...base, clientSeeds: ['ef01', 'abcd'] },
      { ...base, handId: 'table-2' },
    ]) {
      const b = deckFromSeeds(changed);
      const samePlace = a.filter((c, i) => c === b[i]).length;
      expect(samePlace).toBeLessThan(8); // about 1 expected by chance
    }
  });

  it('locks in the scheme: this golden deck must never change silently', () => {
    // If this fails, old hand histories can no longer be verified. Bump FAIRNESS_SCHEME instead.
    const deck = deckFromSeeds({ serverSeed: SEED, clientSeeds: ['abcd'], handId: 'golden-1' });
    expect(FAIRNESS_SCHEME).toBe('poker-shuffle-v1');
    expect(deck.slice(0, 9).map(cardToString).join(' ')).toMatchInlineSnapshot(`"4h 5c 2h Tc Ad 4s 8h Jh Kc"`);
  });

  it('verifies an honest deal, including the cards that were dealt', () => {
    const { record, deck } = provablyFairDeal('table-7', ['0a0b']);
    expect(verifyDeal(record)).toEqual({ ok: true });
    expect(verifyDeal(record, deck.slice(0, 17))).toEqual({ ok: true });
  });

  it('catches a swapped server seed', () => {
    const { record } = provablyFairDeal('table-7', ['0a0b']);
    const result = verifyDeal({ ...record, serverSeed: newServerSeed() });
    expect(result).toMatchObject({ ok: false, reason: 'commitment-mismatch' });
  });

  it('catches a dealt card that does not match the seeds', () => {
    const { record, deck } = provablyFairDeal('table-7', ['0a0b']);
    const dealt = deck.slice(0, 9);
    [dealt[3], dealt[4]] = [dealt[4]!, dealt[3]!];
    expect(verifyDeal(record, dealt)).toMatchObject({ ok: false, reason: 'deck-mismatch' });
  });

  it('rejects malformed inputs instead of guessing', () => {
    expect(verifyDeal({ serverSeed: 'xyz', commitment: '', clientSeeds: [], handId: 'h' })).toMatchObject({
      ok: false,
      reason: 'bad-input',
    });
    expect(() => deckFromSeeds({ serverSeed: SEED, clientSeeds: ['NOT-HEX'], handId: 'h' })).toThrow();
    expect(() => deckFromSeeds({ serverSeed: SEED, clientSeeds: [], handId: 'bad id with spaces' })).toThrow();
  });
});
