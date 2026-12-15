import {
  Hand,
  HmacStream,
  parseCards,
  randomInt,
  type Action,
  type Card,
  type HandConfig,
  type RandomSource,
} from '../src/index';

/** A repeatable random stream for tests, so every run sees the same numbers. */
export function seededSource(label: string): RandomSource {
  return new HmacStream(new Uint8Array(32).fill(42), new TextEncoder().encode(label));
}

/**
 * Build a deck that deals exactly the given cards: hole cards per seat (in
 * hand-seat order), then the board, with burn cards filled in from whatever's
 * left. Mirrors the Hand's deal order: two rounds of one card starting left
 * of the button, then burn-flop-burn-turn-burn-river.
 */
export function stackedDeck(opts: { button: number; hole: string[]; board?: string }): Card[] {
  const n = opts.hole.length;
  const holes = opts.hole.map((h) => parseCards(h));
  const board = opts.board ? parseCards(opts.board) : [];
  const used = new Set<Card>([...holes.flat(), ...board]);
  if (used.size !== holes.flat().length + board.length) throw new Error('Duplicate card in stacked deck');
  const spare = Array.from({ length: 52 }, (_, i) => i).filter((c) => !used.has(c));
  const take = (): Card => {
    const c = spare.shift();
    if (c === undefined) throw new Error('Out of spare cards');
    return c;
  };

  const deck: Card[] = [];
  for (let round = 0; round < 2; round++) {
    for (let k = 1; k <= n; k++) {
      const seat = (opts.button + k) % n;
      deck.push(holes[seat]?.[round] ?? take());
    }
  }
  const boardQueue = board.slice();
  const nextBoard = (): Card => boardQueue.shift() ?? take();
  deck.push(take(), nextBoard(), nextBoard(), nextBoard()); // burn + flop
  deck.push(take(), nextBoard()); // burn + turn
  deck.push(take(), nextBoard()); // burn + river
  deck.push(...spare);
  return deck;
}

export function makeHand(overrides: Partial<HandConfig> & { stacks: number[]; hole?: string[]; board?: string }): Hand {
  const button = overrides.button ?? 0;
  const hole = overrides.hole ?? overrides.stacks.map(() => '');
  return new Hand({
    handId: overrides.handId ?? 'test-1',
    players: overrides.stacks.map((stack, i) => ({ id: `p${i}`, stack })),
    button,
    smallBlind: overrides.smallBlind ?? 50,
    bigBlind: overrides.bigBlind ?? 100,
    deck: overrides.deck ?? stackedDeck({ button, hole: hole.map((h) => h || ''), board: overrides.board ?? '' }),
    posts: overrides.posts,
  });
}

/** Play a list of [seat, action] steps, checking each seat really is the one to act. */
export function play(hand: Hand, steps: [number, Action][]): void {
  for (const [seat, action] of steps) {
    if (hand.seatToAct !== seat) {
      throw new Error(`Expected seat ${seat} to act, but it is seat ${hand.seatToAct}`);
    }
    hand.act(seat, action);
  }
}

/** Check down to the end: every remaining decision is check (or call if needed). */
export function checkDown(hand: Hand): void {
  let guard = 0;
  while (!hand.isComplete) {
    const legal = hand.legalActions()!;
    hand.act(legal.seat, legal.canCheck ? { type: 'check' } : { type: 'call' });
    if (++guard > 100) throw new Error('checkDown did not finish');
  }
}

/** A random legal action, for fuzz testing. */
export function randomLegalAction(hand: Hand, rng: RandomSource): Action {
  const legal = hand.legalActions()!;
  const options: Action[] = [{ type: 'fold' }];
  if (legal.canCheck) options.push({ type: 'check' }, { type: 'check' });
  else options.push({ type: 'call' }, { type: 'call' });
  if (legal.canBetOrRaise) {
    const span = legal.maxTo - legal.minTo;
    const to = legal.minTo + (span > 0 ? randomInt(rng, span + 1) : 0);
    options.push({ type: legal.aggressiveVerb, to }, { type: 'allIn' });
  }
  return options[randomInt(rng, options.length)]!;
}
