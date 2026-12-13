import { freshDeck, type Card } from './cards';
import { randomInt, type RandomSource } from './random';

/**
 * Fisher–Yates shuffle.
 *
 * Walk from the last position to the first. At each position, swap in a card
 * chosen uniformly from the cards not yet placed (positions 0..i). Every one of
 * the n! possible orders comes out exactly equally likely, provided the random
 * numbers are fair, which `randomInt` guarantees.
 *
 * Returns a new array; the input is left untouched.
 */
export function shuffle<T>(items: readonly T[], source: RandomSource): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(source, i + 1);
    const tmp = a[i]!;
    a[i] = a[j]!;
    a[j] = tmp;
  }
  return a;
}

/** A complete 52-card deck, shuffled once, in full, before the hand. */
export function shuffledDeck(source: RandomSource): Card[] {
  return shuffle(freshDeck(), source);
}

/** True if `deck` holds each of the 52 cards exactly once. */
export function isCompleteDeck(deck: readonly Card[]): boolean {
  if (deck.length !== 52) return false;
  const seen = new Uint8Array(52);
  for (const c of deck) {
    if (!Number.isInteger(c) || c < 0 || c > 51 || seen[c]) return false;
    seen[c] = 1;
  }
  return true;
}
