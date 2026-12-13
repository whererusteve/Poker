/**
 * Cards are plain numbers from 0 to 51.
 *
 *   rank = card >> 2   (0 = deuce, 1 = three, ... 12 = ace)
 *   suit = card & 3    (0 = clubs, 1 = diamonds, 2 = hearts, 3 = spades)
 *
 * Numbers are fast to shuffle, compare and send over the network, and they
 * can't carry hidden extra information.
 */
export type Card = number;

export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'cdhs';
export const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'] as const;
export const SUIT_NAMES = ['clubs', 'diamonds', 'hearts', 'spades'] as const;
export const RANK_NAMES = [
  'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight',
  'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace',
] as const;
export const RANK_PLURALS = [
  'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights',
  'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces',
] as const;

export const DECK_SIZE = 52;

export const rankOf = (card: Card): number => card >> 2;
export const suitOf = (card: Card): number => card & 3;
export const makeCard = (rank: number, suit: number): Card => (rank << 2) | suit;

export function isCard(value: unknown): value is Card {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < DECK_SIZE;
}

/** "As", "Td", "2c" */
export function cardToString(card: Card): string {
  if (!isCard(card)) throw new RangeError(`Not a card: ${card}`);
  return RANK_CHARS[rankOf(card)]! + SUIT_CHARS[suitOf(card)]!;
}

/** "A♠", "10♦" for display. */
export function cardToSymbol(card: Card): string {
  const rank = rankOf(card) === 8 ? '10' : RANK_CHARS[rankOf(card)]!;
  return rank + SUIT_SYMBOLS[suitOf(card)]!;
}

/** "Ace of spades" */
export function cardName(card: Card): string {
  return `${RANK_NAMES[rankOf(card)]} of ${SUIT_NAMES[suitOf(card)]}`;
}

/** Parses "As", "td", "10h". */
export function parseCard(text: string): Card {
  const t = text.trim();
  const m = /^(10|[2-9TJQKA])([cdhs])$/i.exec(t);
  if (!m) throw new SyntaxError(`Can't read card "${text}"`);
  const rankText = m[1]!.toUpperCase() === '10' ? 'T' : m[1]!.toUpperCase();
  return makeCard(RANK_CHARS.indexOf(rankText), SUIT_CHARS.indexOf(m[2]!.toLowerCase()));
}

/** Parses "As Kd Qh" or "AsKdQh". */
export function parseCards(text: string): Card[] {
  const compact = text.replace(/[\s,]+/g, '');
  const cards: Card[] = [];
  let i = 0;
  while (i < compact.length) {
    const len = compact.startsWith('10', i) ? 3 : 2;
    cards.push(parseCard(compact.slice(i, i + len)));
    i += len;
  }
  if (new Set(cards).size !== cards.length) throw new SyntaxError(`Duplicate card in "${text}"`);
  return cards;
}

/** A brand-new deck in a fixed order: 2c 2d 2h 2s 3c ... As. */
export function freshDeck(): Card[] {
  return Array.from({ length: DECK_SIZE }, (_, i) => i);
}
