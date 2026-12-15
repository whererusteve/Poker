import { verifyDeal, type Card, type HandEvent } from '@poker/engine';
import { applyEvent, initialState, newSeat, type Contestant, type DisplayState, type HandContext, type RevealCheck } from './display';
import type { RevealedHand, TableMsg } from './messages';
import { realScheduler, type Scheduler } from './runner';

/**
 * One player's screen. It turns the dealer's messages into a DisplayState,
 * with the same reducer the solo game uses, and works out the win chances
 * during an all-in runout.
 *
 * It also keeps notes on every hand it watched: the fingerprint it was shown
 * beforehand, its own cards, the board. When the seeds are revealed it checks
 * them against those notes itself, so a screen never has to take the dealer's
 * word for anything.
 */

export type EquityFn = (hands: Card[][], board: Card[]) => Promise<number[]>;

export interface MySeed {
  seed: string;
  /** The dealer sent a receipt for it. */
  confirmed: boolean;
}

export interface ViewerOptions {
  scheduler?: Scheduler;
  equity?: EquityFn | null;
  /** Multiplier for how long speech bubbles stay up. */
  pace?: () => number;
  /**
   * Online: the random seed this device sent for a fingerprint, and whether
   * the dealer confirmed it took it. A confirmed seed has to be in the shuffle.
   */
  mySeedFor?: (commitment: string) => MySeed | null;
}

/** What this screen noted about a hand while it was played. */
interface Notes {
  handNumber: number;
  commitment: string | null;
  players: number;
  button: number;
  mySeat: number | null;
  myCards: Card[] | null;
  board: Card[];
  awards: Extract<HandEvent, { type: 'pot-awarded' }>[];
  tableSeats: number[];
}

/**
 * Do the revealed cards match what this screen saw? The deal order is fixed:
 * one card each, twice round, starting left of the button; then a burn before
 * the flop, the turn and the river.
 */
export function dealMatchesNotes(
  dealt: readonly Card[],
  n: { players: number; button: number; mySeat: number | null; myCards: Card[] | null; board: Card[] },
): boolean {
  const p = n.players;
  if (n.mySeat !== null && n.myCards) {
    const k = (n.mySeat - n.button - 1 + p) % p;
    if (dealt[k] !== n.myCards[0] || dealt[p + k] !== n.myCards[1]) return false;
  }
  const at = [2 * p + 1, 2 * p + 2, 2 * p + 3, 2 * p + 5, 2 * p + 7];
  return n.board.every((c, i) => dealt[at[i]!] === c);
}

export class Viewer {
  private state: DisplayState;
  private readonly listeners = new Set<() => void>();
  /** Everyone at the table, including anyone who sat down mid-game. */
  private readonly contestants: Contestant[];
  private readonly me: number;
  private readonly scheduler: Scheduler;
  private readonly equity: EquityFn | null;
  private readonly pace: () => number;
  private readonly mySeedFor: ((commitment: string) => MySeed | null) | null;
  private ctx: HandContext | null = null;
  private notes = new Map<string, Notes>();
  private current: Notes | null = null;
  private blindsUp = false;
  private idCounter = 0;
  private bubbleTimers: unknown[] = [];
  private disposed = false;

  constructor(contestants: readonly Contestant[], startingStack: number, me: number, options: ViewerOptions = {}) {
    this.contestants = contestants.slice();
    this.me = me;
    this.scheduler = options.scheduler ?? realScheduler;
    this.equity = options.equity ?? null;
    this.pace = options.pace ?? (() => 1);
    this.mySeedFor = options.mySeedFor ?? null;
    this.state = initialState(contestants, startingStack, me);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): DisplayState => this.state;

  dispose(): void {
    this.disposed = true;
    for (const t of this.bubbleTimers) this.scheduler.clearTimeout(t);
    this.listeners.clear();
  }

  /** Hide your buttons straight away after you act, before the dealer answers. */
  clearPrompt(): void {
    if (this.state.prompt) this.update((s) => (s.prompt = null));
  }

  setAway(seat: number, away: boolean): void {
    if (this.state.seats[seat] && this.state.seats[seat]!.away !== away) this.update((s) => (s.seats[seat]!.away = away));
  }

  /** Catching up after a reconnect: no speech bubbles or splashes for things that already happened. */
  replay(msgs: readonly TableMsg[]): void {
    for (const m of msgs) {
      if (m.t !== 'bubble' && m.t !== 'prompt') this.receive(m, true);
    }
    this.update((s) => {
      s.banner = null;
      s.seats.forEach((x) => (x.bubble = null));
    });
  }

  receive(m: TableMsg, quiet = false): void {
    if (this.disposed) return;
    switch (m.t) {
      case 'hand': {
        this.ctx = { tableSeats: m.tableSeats, myCards: null, mySeat: this.me, nextId: () => ++this.idCounter };
        const mySeat = m.tableSeats.indexOf(this.me);
        this.current = {
          handNumber: m.handNumber,
          commitment: m.commitment,
          players: m.tableSeats.length,
          button: 0,
          mySeat: mySeat >= 0 ? mySeat : null,
          myCards: null,
          board: [],
          awards: [],
          tableSeats: m.tableSeats,
        };
        this.notes.set(m.handId, this.current);
        this.blindsUp = m.blindsUp && !quiet;
        this.update((s) => {
          s.handNumber = m.handNumber;
          s.commitment = m.commitment;
          s.prompt = null;
        });
        return;
      }
      case 'cards':
        if (this.ctx) this.ctx = { ...this.ctx, myCards: m.cards.slice() };
        if (this.current) this.current.myCards = m.cards.slice();
        return;
      case 'event':
        this.onEvent(m.e, quiet);
        return;
      case 'turn':
        this.update((s) => {
          s.toAct = m.seat;
          s.prompt = null;
        });
        return;
      case 'prompt': {
        const now = this.scheduler.now();
        this.update((s) => {
          s.toAct = this.me;
          s.prompt = { legal: m.legal, startedAt: now, deadline: m.ms === null ? null : now + m.ms };
        });
        return;
      }
      case 'bubble':
        this.bubble(m.seat, m.text);
        return;
      case 'seated': {
        // Seats only ever get added at the end, one at a time.
        if (m.seat !== this.contestants.length) return;
        this.contestants.push(m.contestant);
        const isMe = m.seat === this.me;
        this.update((s) => {
          s.seats = [...s.seats, { ...newSeat(m.seat, m.contestant, m.stack, isMe), joining: true }];
          // Anyone already out finishes behind the newcomer: one place further down.
          s.standings = s.standings.map((x) => ({ ...x, place: x.place + 1 }));
          if (s.result) s.result = { ...s.result, place: s.result.place + 1, of: s.result.of + 1 };
          const who = isMe ? 'You sit down' : `${m.contestant.name} sits down`;
          s.log = [...s.log.slice(-79), { id: ++this.idCounter, text: `${who}, and ${isMe ? 'post' : 'posts'} a big blind next hand to join.` }];
        });
        return;
      }
      case 'reveal':
        this.update((s) => {
          for (const h of m.hands) this.applyReveal(s, h);
        });
        return;
      case 'out': {
        this.update((s) => {
          s.standings = [...s.standings.filter((x) => x.seat !== m.seat), { seat: m.seat, place: m.place }].sort((a, b) => a.place - b.place);
          if (m.seat === this.me) {
            s.result = {
              outcome: 'lose',
              place: m.place,
              of: this.contestants.length,
              hands: s.handNumber,
              biggestPot: s.biggestPotWon,
              knockedOutBy: m.by !== null ? (this.contestants[m.by]?.name ?? null) : null,
            };
            if (s.status === 'playing') s.status = 'out';
          }
        });
        return;
      }
      case 'over':
        this.update((s) => {
          if (m.winner !== null) {
            s.standings = [{ seat: m.winner, place: 1 }, ...s.standings.filter((x) => x.seat !== m.winner)];
            if (m.winner === this.me) {
              s.result = { outcome: 'win', place: 1, of: this.contestants.length, hands: s.handNumber, biggestPot: s.biggestPotWon, knockedOutBy: null };
            }
          }
          s.status = 'match-over';
          s.toAct = null;
          s.prompt = null;
        });
        return;
    }
  }

  // --- Events ------------------------------------------------------------------

  private onEvent(e: HandEvent, quiet: boolean): void {
    if (!this.ctx) return;
    const notes = this.current;
    this.state = applyEvent(this.state, e, this.ctx);
    if (this.state.prompt) this.state = { ...this.state, prompt: null };
    switch (e.type) {
      case 'hand-start':
        if (notes) notes.button = e.button;
        if (this.blindsUp) {
          const sub = `${e.smallBlind.toLocaleString('en-US')} / ${e.bigBlind.toLocaleString('en-US')}`;
          this.state = { ...this.state, banner: { id: ++this.idCounter, kind: 'level', text: 'BLINDS UP', sub } };
        }
        break;
      case 'street':
        if (notes) notes.board = e.board.slice();
        if (this.state.runout && !quiet) this.updateEquity();
        break;
      case 'all-in-runout':
        if (!quiet) this.updateEquity();
        break;
      case 'pot-awarded':
        notes?.awards.push(e);
        break;
      case 'hand-end':
        if (notes) {
          const handId = this.state.handId!;
          const entry = { handNumber: notes.handNumber, handId, summary: this.summarise(notes), commitment: notes.commitment, reveal: null };
          this.state = { ...this.state, history: [entry, ...this.state.history.filter((h) => h.handId !== handId)].slice(0, 200) };
        }
        break;
      default:
        break;
    }
    this.emit();
  }

  private summarise(notes: Notes): string {
    const main = notes.awards[0];
    if (!main) return '';
    const names = main.winners.map((w) => {
      const t = notes.tableSeats[w]!;
      return t === this.me ? 'You' : (this.contestants[t]?.name ?? '?');
    });
    const total = notes.awards.reduce((a, e) => a + e.amount, 0);
    const verb = names.length > 1 || names[0] === 'You' ? 'win' : 'wins';
    return `${names.join(' and ')} ${verb} ${total.toLocaleString('en-US')}${main.description ? ` with ${main.description}` : ''}`;
  }

  // --- Checking a reveal ----------------------------------------------------------

  private applyReveal(s: DisplayState, h: RevealedHand): void {
    const notes = this.notes.get(h.handId) ?? null;
    const verdict = verifyDeal(h.fairness, h.dealt);
    const checks: RevealCheck['checks'] = [];
    const sameFingerprint = notes === null || notes.commitment === h.fairness.commitment;
    checks.push({ label: 'The seed matches the fingerprint shown before the hand', ok: verdict.ok && sameFingerprint });
    if (notes) {
      const mine = dealMatchesNotes(h.dealt, notes);
      checks.push({ label: notes.mySeat !== null ? 'Your cards and the board came from this deck' : 'The board came from this deck', ok: mine });
    }
    if (this.mySeedFor && notes?.commitment) {
      const mine = this.mySeedFor(notes.commitment);
      const used = mine !== null && h.fairness.clientSeeds.includes(mine.seed);
      if (mine?.confirmed || used) {
        checks.push({ label: "Your device's random seed went into the shuffle", ok: used });
      } else if (mine) {
        // Sent, but never confirmed. Usually a connection that dropped at that moment; worth showing either way.
        checks.push({
          label: "The dealer didn't confirm your device's seed for this hand, so the shuffle went ahead without it",
          ok: true,
          note: true,
        });
      }
    }
    const reveal: RevealCheck = { fairness: h.fairness, dealt: h.dealt, ok: checks.every((c) => c.ok), checks };
    const existing = s.history.find((x) => x.handId === h.handId);
    if (existing) {
      s.history = s.history.map((x) => (x.handId === h.handId ? { ...x, reveal } : x));
    } else {
      s.history = [...s.history, { handNumber: h.handNumber, handId: h.handId, summary: '', commitment: notes?.commitment ?? null, reveal }].sort(
        (a, b) => b.handNumber - a.handNumber,
      );
    }
  }

  // --- Speech bubbles and win chances ---------------------------------------------

  private bubble(seat: number, text: string): void {
    const id = ++this.idCounter;
    this.update((s) => {
      if (s.seats[seat]) s.seats[seat]!.bubble = { id, text };
    });
    const timer = this.scheduler.setTimeout(() => {
      this.update((s) => {
        const x = s.seats[seat];
        if (x?.bubble?.id === id) x.bubble = null;
      });
    }, Math.max(1500, 3000 * this.pace()));
    this.bubbleTimers.push(timer);
  }

  private updateEquity(): void {
    if (!this.equity) return;
    const live = this.state.seats.filter((s) => s.inHand && !s.folded && s.cards);
    if (live.length < 2 || this.state.board.length >= 5) {
      if (this.state.board.length >= 5) this.update((s) => s.seats.forEach((x) => (x.equity = null)));
      return;
    }
    const handId = this.state.handId;
    const boardLength = this.state.board.length;
    this.equity(live.map((s) => s.cards!), this.state.board).then(
      (eq) => {
        if (this.disposed || this.state.handId !== handId || this.state.board.length !== boardLength) return;
        this.update((s) => {
          live.forEach((x, i) => {
            s.seats[x.index]!.equity = eq[i]!;
          });
        });
      },
      () => undefined,
    );
  }

  // --- Plumbing ----------------------------------------------------------------------

  private update(fn: (s: DisplayState) => void): void {
    const next: DisplayState = { ...this.state, seats: this.state.seats.map((s) => ({ ...s })) };
    fn(next);
    this.state = next;
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
