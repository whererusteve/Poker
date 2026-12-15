/**
 * Terminal table: play No-Limit Hold'em against bots, right in the terminal.
 *
 *   npm run play                     you against five bots
 *   npm run play -- --bots 2         a smaller table
 *   npm run play -- --fast           no pauses between bot moves
 *   npm run play -- --client-seed X  use your own seed for every hand (see "verify")
 *   npm run play -- --auto --hands 300   bots only, no input: a quick self-test
 *
 * This is a stand-in for the real arcade table, which comes next. It exists to
 * play the engine end to end: every rule, every pot, every "verify this hand".
 */
import { createInterface } from 'node:readline';
import {
  BOT_STYLES,
  CryptoRandomSource,
  IllegalActionError,
  ProvablyFairDealer,
  Table,
  cardToString,
  cardToSymbol,
  simpleBotAction,
  suitOf,
  verifyDeal,
  type Action,
  type BotStyle,
  type Card,
  type Hand,
  type HandEvent,
  type LegalActions,
} from '../src/index';

// ---------------------------------------------------------------------------
// Options

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
if (flag('--help') || flag('-h')) {
  console.log(
    'Usage: npm run play -- [--bots 1-8] [--stack N] [--fast] [--no-color] [--client-seed TEXT] [--auto --hands N --verbose]',
  );
  process.exit(0);
}
const AUTO = flag('--auto');
const VERBOSE = flag('--verbose');
const FAST = AUTO || flag('--fast');
const BOTS = clampInt(option('--bots'), 1, 8, 5);
const STACK = clampInt(option('--stack'), 100, 1_000_000, 1500);
const MAX_HANDS = clampInt(option('--hands'), 1, 1_000_000, AUTO ? 500 : 1_000_000);
/** Your own seed, as any phrase. The fairness scheme takes hex, so the phrase's bytes are written as hex. */
const CLIENT_SEED_TEXT = option('--client-seed');
const CLIENT_SEED = CLIENT_SEED_TEXT === undefined ? undefined : Buffer.from(CLIENT_SEED_TEXT, 'utf8').toString('hex');

function clampInt(text: string | undefined, min: number, max: number, fallback: number): number {
  if (text === undefined) return fallback;
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// ---------------------------------------------------------------------------
// Neon colours from the style tile (docs/design/STYLE_TILE.md)

const COLOR = !flag('--no-color') && !process.env.NO_COLOR && (AUTO ? false : process.stdout.isTTY === true);
const rgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}`;
};
const paint = (fg: string | null, bg: string | null = null, bold = false) => (text: string) =>
  COLOR
    ? `${bold ? '\x1b[1m' : ''}${fg ? `\x1b[38;2;${rgb(fg)}m` : ''}${bg ? `\x1b[48;2;${rgb(bg)}m` : ''}${text}\x1b[0m`
    : text;
const neon = {
  magenta: paint('#FF2A6D', null, true),
  cyan: paint('#05D9E8', null, true),
  orange: paint('#FF6C11', null, true),
  yellow: paint('#FFD319', null, true),
  white: paint('#F5F3FF'),
  muted: paint('#B9AEDC'),
  violet: paint('#7B2FF7', null, true),
};
// Four-colour deck, printed like little card faces.
const SUIT_INK = ['#00804A', '#0057D9', '#D3003F', '#0D0221']; // clubs, diamonds, hearts, spades
const card = (c: Card) => paint(SUIT_INK[suitOf(c)]!, '#F5F3FF', true)(` ${cardToSymbol(c)} `);
const cards = (cs: readonly Card[]) => cs.map(card).join(' ');
const faceDown = () => paint('#F5F3FF', '#7B2FF7')(' ▒▒ ');
const chips = (n: number) => n.toLocaleString('en-US');
const rule = (label = '') => neon.violet(`── ${label} ${'─'.repeat(Math.max(0, 56 - label.length))}`);

/** Pad to a width, counting only the characters you can see (colour codes take no space). */
const pad = (text: string, width: number) =>
  text + ' '.repeat(Math.max(0, width - text.replace(/\x1b\[[0-9;]*m/g, '').length));

const pause = (ms: number) => (FAST ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));
const say = (text = '') => {
  if (!AUTO || VERBOSE) console.log(text);
};

// ---------------------------------------------------------------------------
// Input: a small line queue, so piped input and typing both work.

const rl = AUTO ? null : createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const queued: string[] = [];
let waiting: ((line: string | null) => void) | null = null;
let inputClosed = false;
rl?.on('line', (line) => {
  if (waiting) {
    const w = waiting;
    waiting = null;
    w(line);
  } else queued.push(line);
});
rl?.on('close', () => {
  inputClosed = true;
  waiting?.(null);
  waiting = null;
});
function ask(prompt: string): Promise<string | null> {
  process.stdout.write(prompt);
  const next = queued.shift();
  if (next !== undefined) {
    if (!process.stdin.isTTY) process.stdout.write(`${next}\n`);
    return Promise.resolve(next);
  }
  if (inputClosed) return Promise.resolve(null);
  return new Promise((resolve) => {
    waiting = (line) => {
      if (line !== null && !process.stdin.isTTY) process.stdout.write(`${line}\n`);
      resolve(line);
    };
  });
}

// ---------------------------------------------------------------------------
// The table

const styles = Object.entries(BOT_STYLES) as [string, BotStyle][];
const players = [
  ...(AUTO ? [] : [{ name: 'You', style: null as BotStyle | null, styleName: '' }]),
  ...Array.from({ length: AUTO ? BOTS + 1 : BOTS }, (_, i) => {
    const [styleName, style] = styles[i % styles.length]!;
    return { name: `Bot ${i + 1}`, style: style as BotStyle | null, styleName };
  }),
];
const HUMAN = AUTO ? -1 : 0;

const table = new Table({
  id: `t${Date.now().toString(36)}`,
  seats: players.map((p, i) => ({ id: `seat-${i}`, name: p.name, stack: STACK })),
  levels: [
    { smallBlind: 10, bigBlind: 20, hands: 10 },
    { smallBlind: 15, bigBlind: 30, hands: 10 },
    { smallBlind: 25, bigBlind: 50, hands: 10 },
    { smallBlind: 50, bigBlind: 100, hands: 10 },
    { smallBlind: 75, bigBlind: 150, hands: 10 },
    { smallBlind: 100, bigBlind: 200, hands: 10 },
    { smallBlind: 150, bigBlind: 300, hands: 10 },
    { smallBlind: 200, bigBlind: 400, hands: 10 },
    { smallBlind: 300, bigBlind: 600, hands: 10 },
    { smallBlind: 500, bigBlind: 1000 },
  ],
  dealer: new ProvablyFairDealer(CLIENT_SEED ? () => [CLIENT_SEED] : undefined),
});
const botRng = new CryptoRandomSource();
const total = STACK * players.length;

const isHuman = (handSeat: number) => table.tableSeat(handSeat) === HUMAN;
const botName = (handSeat: number) => players[table.tableSeat(handSeat)]!.name;
/** "Bot 2 raises" but "You raise": the verb has to agree with the player. */
const subject = (handSeat: number, botVerb: string, youVerb: string) =>
  isHuman(handSeat) ? `${neon.cyan('You')} ${youVerb}` : `${neon.white(botName(handSeat))} ${botVerb}`;
const objectName = (handSeat: number) => (isHuman(handSeat) ? neon.cyan('you') : neon.white(botName(handSeat)));
const label = (handSeat: number) => (isHuman(handSeat) ? neon.cyan(pad('You', 6)) : neon.white(pad(botName(handSeat), 6)));

// ---------------------------------------------------------------------------
// Narration: turn engine events into lines of text

function narrate(e: HandEvent, hand: Hand): void {
  switch (e.type) {
    case 'hand-start':
    case 'hand-end':
      break;
    case 'blind': {
      const amount = e.blind === 'post' ? `a big blind to join, ${neon.yellow(chips(e.amount))}` : `the ${e.blind} blind ${neon.yellow(chips(e.amount))}`;
      const allIn = e.allIn ? neon.orange(isHuman(e.seat) ? ' and are all in' : ' and is all in') : '';
      say(subject(e.seat, `posts ${amount}`, `post ${amount}`) + allIn);
      break;
    }
    case 'hole-cards-dealt': {
      const mine = HUMAN === -1 ? null : table.handSeat(HUMAN);
      if (mine !== null) say(`Your cards  ${cards(hand.seatView(mine).holeCards)}`);
      break;
    }
    case 'action': {
      const allIn = e.allIn ? neon.orange('  ALL IN') : '';
      const line =
        e.action === 'fold'
          ? subject(e.seat, neon.muted('folds'), neon.muted('fold'))
          : e.action === 'check'
            ? subject(e.seat, 'checks', 'check')
            : e.action === 'call'
              ? subject(e.seat, `calls ${neon.yellow(chips(e.amount))}`, `call ${neon.yellow(chips(e.amount))}`)
              : e.action === 'bet'
                ? subject(e.seat, `bets ${neon.yellow(chips(e.to))}`, `bet ${neon.yellow(chips(e.to))}`)
                : subject(e.seat, `raises to ${neon.yellow(chips(e.to))}`, `raise to ${neon.yellow(chips(e.to))}`);
      say(line + allIn);
      break;
    }
    case 'street':
      say();
      say(`${neon.violet(`── ${e.street.toUpperCase()} ──`)}  ${cards(e.board)}   ${neon.muted(`pot ${chips(hand.publicView().pot)}`)}`);
      break;
    case 'all-in-runout':
      say();
      say(neon.orange('Cards up! Nobody can bet any more, so the board runs out.'));
      for (const h of e.hands) say(`  ${label(h.seat)}  ${cards(h.cards)}`);
      break;
    case 'uncalled-returned':
      say(neon.muted(`${chips(e.amount)} uncalled goes back to `) + objectName(e.seat));
      break;
    case 'showdown':
      say();
      say(rule('SHOWDOWN'));
      for (const h of e.hands) say(`  ${label(h.seat)}  ${cards(h.cards)}  ${neon.muted(h.description)}`);
      break;
    case 'pot-awarded': {
      const potName = e.potIndex === 0 ? (hasSidePots(hand) ? 'the main pot' : 'the pot') : `side pot ${e.potIndex}`;
      const how = e.description ? ` with ${e.description}` : '';
      const amount = neon.yellow(chips(e.amount));
      if (e.winners.length === 1) {
        const w = e.winners[0]!;
        say(subject(w, `${neon.magenta('wins')} ${potName} ${amount}`, `${neon.magenta('win')} ${potName} ${amount}`) + how);
      } else {
        // Put "You" first so the sentence reads naturally.
        const order = e.winners.map((w, i) => ({ w, share: e.shares[i]! })).sort((a, b) => Number(isHuman(b.w)) - Number(isHuman(a.w)));
        const names = order.map(({ w }, i) => (i === 0 && isHuman(w) ? neon.cyan('You') : objectName(w)));
        const who = names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
        const each = order.map(({ share }) => chips(share)).join(' / ');
        say(`${who} ${neon.magenta('split')} ${potName} ${amount} (${each})${how}`);
      }
      break;
    }
  }
}

function hasSidePots(hand: Hand): boolean {
  return hand.publicView().events.some((e) => e.type === 'pot-awarded' && e.potIndex > 0);
}

function showTable(hand: Hand, mySeat: number): void {
  const view = hand.seatView(mySeat);
  say();
  say(`Board  ${view.board.length ? cards(view.board) : neon.muted('(no cards yet)')}   Pot ${neon.yellow(chips(view.pot))}`);
  for (const p of view.players) {
    const button = p.seat === view.button ? neon.yellow('D') : ' ';
    const status = p.folded
      ? neon.muted('folded')
      : p.allIn
        ? neon.orange('ALL IN')
        : p.committedStreet > 0
          ? `in for ${chips(p.committedStreet)}`
          : '';
    const hole = p.seat === mySeat ? cards(view.holeCards) : p.folded ? '' : `${faceDown()} ${faceDown()}`;
    say(` ${button} ${label(p.seat)} ${chips(p.stack).padStart(9)}  ${pad(status, 12)} ${hole}`);
  }
}

function optionsText(legal: LegalActions): string {
  const parts = [`${neon.cyan('f')}old`];
  if (legal.canCheck) parts.push(`chec${neon.cyan('k')}`);
  else parts.push(`${neon.cyan('c')}all ${chips(legal.toCall)}${legal.callIsAllIn ? ' (all in)' : ''}`);
  if (legal.canBetOrRaise) {
    // When the stack is too short for a full raise, going all in is the only raise, so list it once.
    if (legal.minTo < legal.maxTo) {
      const key = legal.aggressiveVerb === 'bet' ? 'b' : 'r';
      parts.push(`${neon.cyan(key)} <amount> to ${legal.aggressiveVerb} (${chips(legal.minTo)}–${chips(legal.maxTo)})`);
    }
    parts.push(`${neon.cyan('a')}ll in ${chips(legal.maxTo)}`);
  }
  return parts.join('  ·  ');
}

const HELP = `
${neon.magenta('How to play')}
  f            fold
  k            check (when nobody has bet)
  c            call
  r 300        raise so your total this round is 300 (b 300 works too)
  a            all in
  t            show the table again
  v            verify the last finished hand
  h            this help
  q            quit
`;

/** Ask the human for a move. Returns null if they quit. */
async function humanAction(hand: Hand, seat: number): Promise<Action | null> {
  const legal = hand.legalActions()!;
  showTable(hand, seat);
  say(neon.muted(optionsText(legal)));
  for (;;) {
    const raw = await ask(neon.magenta('Your move › '));
    if (raw === null) return null;
    const [cmd = '', amountText] = raw.trim().toLowerCase().split(/\s+/);
    const amount = amountText === undefined ? NaN : Number.parseInt(amountText.replace(/[,_]/g, ''), 10);
    switch (cmd) {
      case 'f':
      case 'fold':
        if (legal.canCheck) {
          const sure = await ask(neon.muted('You could check for free. Fold anyway? (y/n) '));
          if (sure?.trim().toLowerCase() !== 'y') continue;
        }
        return { type: 'fold' };
      case 'k':
      case 'check':
        if (!legal.canCheck) {
          say(neon.orange(`You can't check: it's ${chips(legal.toCall)} to call.`));
          continue;
        }
        return { type: 'check' };
      case 'c':
      case 'call':
        return legal.canCheck ? { type: 'check' } : { type: 'call' };
      case 'r':
      case 'raise':
      case 'b':
      case 'bet':
        if (!legal.canBetOrRaise) {
          say(neon.orange("Raising isn't open to you here."));
          continue;
        }
        if (!Number.isFinite(amount)) {
          say(neon.orange(`Say how much, for example: r ${legal.minTo}`));
          continue;
        }
        if (amount >= legal.maxTo) return { type: 'allIn' };
        if (amount < legal.minTo) {
          say(neon.orange(`The smallest ${legal.aggressiveVerb} is to ${chips(legal.minTo)}.`));
          continue;
        }
        return { type: 'raise', to: amount };
      case 'a':
      case 'allin':
        if (!legal.canBetOrRaise) {
          say(neon.orange(legal.canCheck ? "Raising isn't open to you here: check or fold." : `Raising isn't open to you here: call ${chips(legal.toCall)} or fold.`));
          continue;
        }
        return { type: 'allIn' };
      case 't':
        showTable(hand, seat);
        say(neon.muted(optionsText(legal)));
        continue;
      case 'v':
        verifyLast();
        continue;
      case 'h':
      case '?':
        say(HELP);
        continue;
      case 'q':
      case 'quit':
        return null;
      default:
        say(neon.muted('Type h for the list of moves.'));
    }
  }
}

// ---------------------------------------------------------------------------
// Verify

let lastFinished: { hand: Hand; fairness: NonNullable<typeof table.currentFairness> } | null = null;

function verifyLast(): void {
  if (!lastFinished) {
    say(neon.muted('No finished hand to verify yet.'));
    return;
  }
  const { hand, fairness } = lastFinished;
  const result = verifyDeal(fairness, hand.dealtCards());
  say();
  say(rule(`VERIFY ${hand.handId}`));
  say(`Before the hand the dealer promised this fingerprint:`);
  say(`  ${neon.cyan(fairness.commitment)}`);
  say(`Now it reveals the secret seed:`);
  say(`  ${neon.yellow(fairness.serverSeed)}`);
  const phrase = CLIENT_SEED_TEXT === undefined ? '' : ` (your phrase "${CLIENT_SEED_TEXT}" written as hex)`;
  say(`Mixed with the player seed ${neon.white(JSON.stringify(fairness.clientSeeds))}${phrase} and hand id ${neon.white(fairness.handId)}.`);
  say(
    result.ok
      ? neon.cyan('✔ The seed matches the fingerprint, and re-shuffling from it gives exactly the cards that were dealt.')
      : neon.orange(`✘ Verification failed: ${result.reason}. ${result.detail}`),
  );
  say(neon.muted('Every card that came off the deck, in order (hole cards, burns, board):'));
  say(`  ${cards(hand.dealtCards())}`);
  const seeds = fairness.clientSeeds.map((c) => ` --client-seed ${c}`).join('');
  const dealtText = hand.dealtCards().map(cardToString).join(' ');
  say(neon.muted('Check it yourself, with a separate program that shares no code with the game:'));
  say(
    `  python3 scripts/verify_deal.py --server-seed ${fairness.serverSeed}${seeds} --hand-id ${fairness.handId} ` +
      `--commitment ${fairness.commitment} --cards "${dealtText}"`,
  );
}

// ---------------------------------------------------------------------------
// Main loop

async function main(): Promise<number> {
  if (!AUTO) {
    say();
    say(`  ${neon.magenta('NO-LIMIT')} ${neon.cyan("HOLD'EM")}   ${neon.muted('terminal table · the honest dealer')}`);
    say(neon.muted(`  You and ${BOTS} bot${BOTS === 1 ? '' : 's'}, ${chips(STACK)} chips each. Blinds go up every 10 hands.`));
    say(neon.muted('  Type h at any prompt for help.'));
  }

  let showdowns = 0;
  let verified = 0;
  while (!table.isOver && table.handsPlayed < MAX_HANDS) {
    if (!AUTO && table.seats[HUMAN]!.stack === 0) break;
    const hand = table.startHand();
    const fairness = table.currentFairness!;
    say();
    say(rule(`HAND ${table.handsPlayed} · BLINDS ${chips(hand.smallBlind)}/${chips(hand.bigBlind)}`));
    say(neon.muted(`Dealer's fingerprint for this deal: ${fairness.commitment.slice(0, 16)}…  (type v after the hand to check it)`));

    let seen = 0;
    const flush = () => {
      const events = hand.publicView().events;
      for (; seen < events.length; seen++) narrate(events[seen]!, hand);
    };
    flush();

    while (!hand.isComplete) {
      const seat = hand.seatToAct!;
      let action: Action | null;
      if (isHuman(seat)) {
        action = await humanAction(hand, seat);
        if (action === null) {
          say(neon.muted('Thanks for playing.'));
          return 0;
        }
      } else {
        await pause(450);
        const player = players[table.tableSeat(seat)]!;
        action = simpleBotAction(hand.seatView(seat), botRng, player.style!);
      }
      try {
        hand.act(seat, action);
      } catch (err) {
        if (err instanceof IllegalActionError) {
          say(neon.orange(err.message));
          continue;
        }
        throw err;
      }
      flush();
    }

    table.collect();
    lastFinished = { hand, fairness };
    if (hand.handResult!.wentToShowdown) showdowns++;

    // Self-checks that run on every hand.
    const inPlay = table.seats.reduce((s, p) => s + p.stack, 0);
    if (inPlay !== total) throw new Error(`Chip count is off after ${hand.handId}: ${inPlay} vs ${total}`);
    const check = verifyDeal(fairness, hand.dealtCards());
    if (!check.ok) throw new Error(`Hand ${hand.handId} failed verification: ${check.detail}`);
    verified++;

    if (!AUTO && !table.isOver && table.seats[HUMAN]!.stack > 0) {
      for (;;) {
        const raw = await ask(neon.muted('Enter for the next hand · v verify · q quit › '));
        const cmd = raw?.trim().toLowerCase() ?? 'q';
        if (cmd === 'v') verifyLast();
        else if (cmd === 'h') say(HELP);
        else if (cmd === 'q') {
          say(neon.muted('Thanks for playing.'));
          return 0;
        } else break;
      }
    }
  }

  say();
  if (AUTO) {
    const stacks = table.seats.map((s) => `${s.name}: ${chips(s.stack)}`).join(', ');
    console.log(
      `Auto play finished: ${table.handsPlayed} hands, ${showdowns} showdowns, ${verified} deals verified, chips conserved.\n${stacks}`,
    );
  } else if (table.seats[HUMAN]!.stack === 0) {
    const left = table.seatsWithChips().length;
    say(neon.orange(`You're out of chips. You finished in place ${left + 1} of ${players.length}.`));
  } else if (table.isOver) {
    say(neon.magenta(`★ You took every chip on the table. Champion. ★`));
  }
  return 0;
}

main()
  .then((code) => {
    rl?.close();
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    rl?.close();
    console.error(err);
    process.exitCode = 1;
  });
