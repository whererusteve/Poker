import { newClientSeed, type Action } from '@poker/engine';
import {
  Viewer,
  type MySeed,
  type ClientMsg,
  type DisplayState,
  type EquityFn,
  type LobbyState,
  type MatchController,
  type RoomSettings,
  type ServerMsg,
  type TableMsg,
} from '@poker/game';

/**
 * This browser's side of an online table.
 *
 * `OnlineSession` keeps one live connection to the game server: it reconnects
 * by itself, takes your seat back with the token the server gave you, and
 * answers each hand's fingerprint with a fresh random seed from this device.
 * React screens read its state through `subscribe`/`getState`.
 *
 * `NetworkController` is the online twin of the solo GameController: the match
 * screen can't tell them apart.
 */

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'unavailable';

export interface OnlineState {
  connection: ConnectionStatus;
  lobby: LobbyState | null;
  /** The match on screen, if any (it stays after the game ends, until you go back to the lobby). */
  match: NetworkController | null;
  /** The last thing the server turned down, in words for people. */
  error: string | null;
  /** This seat was opened somewhere else, so this tab stopped. */
  replaced: boolean;
}

/** Your seat at a table, kept on this device so a reload can take it back. */
export interface SavedSeat {
  code: string;
  token: string;
  savedAt: number;
}

const SEAT_KEY = 'poker.online.seat.v1';
const NAME_KEY = 'poker.online.name.v1';
/** A saved seat older than this isn't worth trying. */
const SEAT_MAX_AGE_MS = 12 * 60 * 60_000;

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}

export function savedSeat(): SavedSeat | null {
  try {
    const raw = storage('local')?.getItem(SEAT_KEY);
    if (!raw) return null;
    const seat = JSON.parse(raw) as SavedSeat;
    if (typeof seat.code !== 'string' || typeof seat.token !== 'string' || Date.now() - seat.savedAt > SEAT_MAX_AGE_MS) return null;
    return seat;
  } catch {
    return null;
  }
}

function saveSeat(seat: SavedSeat | null): void {
  const s = storage('local');
  if (!s) return;
  if (seat) s.setItem(SEAT_KEY, JSON.stringify(seat));
  else s.removeItem(SEAT_KEY);
}

export function savedName(): string {
  return storage('local')?.getItem(NAME_KEY) ?? '';
}

export function saveName(name: string): void {
  storage('local')?.setItem(NAME_KEY, name);
}

/** Where the game server is: the same address the game came from, unless the build says otherwise. */
export function serverUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (configured) return configured;
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/ws`;
}

/** Seeds this device sent, per fingerprint, kept for this tab so a reload can still check them. */
class SeedBook {
  private seeds = new Map<string, { seed: string; confirmed: boolean }>();
  private key = '';

  open(code: string): void {
    this.key = `poker.online.seeds.${code}`;
    try {
      const raw = storage('session')?.getItem(this.key);
      this.seeds = new Map(raw ? (JSON.parse(raw) as [string, { seed: string; confirmed: boolean }][]) : []);
    } catch {
      this.seeds = new Map();
    }
  }

  /** A seed for this fingerprint: the one already sent, or a new one. */
  seedFor(commitment: string): { seed: string; fresh: boolean } {
    const known = this.seeds.get(commitment);
    if (known) return { seed: known.seed, fresh: false };
    const seed = newClientSeed();
    this.seeds.set(commitment, { seed, confirmed: false });
    this.persist();
    return { seed, fresh: true };
  }

  confirm(commitment: string): void {
    const s = this.seeds.get(commitment);
    if (s && !s.confirmed) {
      s.confirmed = true;
      this.persist();
    }
  }

  /** The seed sent for a fingerprint, and whether the server confirmed it (then it has to have used it). */
  lookup = (commitment: string): MySeed | null => {
    const s = this.seeds.get(commitment);
    return s ? { seed: s.seed, confirmed: s.confirmed } : null;
  };

  private persist(): void {
    // Keep the most recent 600 (a very long match).
    const entries = [...this.seeds.entries()].slice(-600);
    try {
      storage('session')?.setItem(this.key, JSON.stringify(entries));
    } catch {
      // Storage full or off: checks still work until the tab closes.
    }
  }
}

export class NetworkController implements MatchController {
  readonly viewer: Viewer;
  readonly seat: number;
  readonly shotClock: number;
  private readonly sendMsg: (msg: ClientMsg) => void;
  private lastPrompt: { msg: Extract<TableMsg, { t: 'prompt' }>; at: number } | null = null;

  constructor(
    init: Extract<ServerMsg, { t: 'match' }>,
    send: (msg: ClientMsg) => void,
    options: { equity: EquityFn | null; mySeedFor: (commitment: string) => MySeed | null },
  ) {
    this.seat = init.seat;
    this.shotClock = init.shotClock;
    this.sendMsg = send;
    this.viewer = new Viewer(init.contestants, init.startingStack, init.seat, { equity: options.equity, mySeedFor: options.mySeedFor });
  }

  subscribe = (fn: () => void) => this.viewer.subscribe(fn);
  getState = (): DisplayState => this.viewer.getState();

  receive(m: TableMsg): void {
    if (m.t === 'prompt') this.lastPrompt = { msg: m, at: Date.now() };
    if (m.t === 'turn' && m.seat !== this.seat) this.lastPrompt = null;
    this.viewer.receive(m);
  }

  act(action: Action): string | null {
    if (!this.viewer.getState().prompt) return 'It is not your turn.';
    this.sendMsg({ t: 'act', action });
    this.viewer.clearPrompt();
    return null;
  }

  /** The server turned the move down (or the connection hiccupped): put your buttons back. */
  restorePrompt(): void {
    const p = this.lastPrompt;
    if (!p || this.viewer.getState().prompt) return;
    const ms = p.msg.ms === null ? null : Math.max(0, p.msg.ms - (Date.now() - p.at));
    this.viewer.receive({ ...p.msg, ms });
  }

  dispose(): void {
    this.viewer.dispose();
  }
}

export class OnlineSession {
  private state: OnlineState = { connection: 'idle', lobby: null, match: null, error: null, replaced: false };
  private readonly listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private outbox: ClientMsg[] = [];
  private seat: SavedSeat | null = null;
  private readonly seeds = new SeedBook();
  private retries = 0;
  /** Waiting to hear whether the server still holds our seat. */
  private resuming = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeard = 0;
  private disposed = false;
  private readonly url: string;
  private readonly equity: EquityFn | null;

  constructor(options: { url?: string; equity?: EquityFn | null } = {}) {
    this.url = options.url ?? serverUrl();
    this.equity = options.equity ?? null;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): OnlineState => this.state;

  private set(next: Partial<OnlineState>): void {
    this.state = { ...this.state, ...next };
    for (const fn of this.listeners) fn();
  }

  // --- What the screens ask for -----------------------------------------------------

  create(name: string, settings: RoomSettings): void {
    this.set({ error: null });
    this.send({ t: 'create', name, settings });
  }

  join(code: string, name: string): void {
    this.set({ error: null });
    this.send({ t: 'join', code, name });
  }

  /** Take back a seat saved on this device. */
  resume(seat: SavedSeat): void {
    this.seat = seat;
    this.seeds.open(seat.code);
    this.set({ error: null, replaced: false });
    this.resuming = true;
    this.send({ t: 'resume', code: seat.code, token: seat.token });
  }

  changeSettings(settings: RoomSettings): void {
    this.send({ t: 'settings', settings });
  }

  start(): void {
    this.set({ error: null });
    this.send({ t: 'start' });
  }

  /** Done looking at the last match's results. */
  closeMatch(): void {
    this.state.match?.dispose();
    this.set({ match: null });
  }

  leave(): void {
    if (this.state.lobby) this.send({ t: 'leave' });
    saveSeat(null);
    this.seat = null;
    this.state.match?.dispose();
    this.set({ lobby: null, match: null, error: null });
  }

  clearError(): void {
    this.set({ error: null });
  }

  dispose(): void {
    this.disposed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.state.match?.dispose();
    this.ws?.close(1000);
    this.ws = null;
    this.listeners.clear();
  }

  // --- The connection ---------------------------------------------------------------

  private send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    // Moves are only good for the moment; everything else waits for the connection.
    if (msg.t !== 'act' && msg.t !== 'seed') this.outbox.push(msg);
    this.connect();
  }

  private connect(): void {
    if (this.disposed || this.state.replaced || (this.ws && this.ws.readyState <= WebSocket.OPEN)) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.set({ connection: this.retries > 0 ? 'reconnecting' : 'connecting' });
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.set({ connection: 'unavailable' });
      return;
    }
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.retries = 0;
      this.lastHeard = Date.now();
      this.set({ connection: 'open' });
      // Back after a drop: take the seat back before anything else.
      const queued = this.outbox.splice(0);
      const startsFresh = queued.some((m) => m.t === 'create' || m.t === 'join' || m.t === 'resume');
      if (this.seat && !startsFresh) {
        this.resuming = true;
        ws.send(JSON.stringify({ t: 'resume', code: this.seat.code, token: this.seat.token } satisfies ClientMsg));
      }
      for (const m of queued) ws.send(JSON.stringify(m));
      this.startPinging();
    };
    ws.onmessage = (e) => {
      this.lastHeard = Date.now();
      let msg: ServerMsg;
      try {
        msg = JSON.parse(String(e.data)) as ServerMsg;
      } catch {
        return;
      }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer) clearInterval(this.pingTimer);
      if (this.disposed || this.state.replaced) return;
      if (!opened && this.retries === 0 && !this.seat) {
        // Never got through, and there's no table to get back to: there's probably no server here.
        this.outbox = [];
        this.set({ connection: 'unavailable' });
        return;
      }
      if (!this.seat) {
        this.set({ connection: 'idle' });
        return;
      }
      this.retries += 1;
      const wait = Math.min(8000, 500 * 2 ** Math.min(this.retries - 1, 4));
      this.set({ connection: 'reconnecting' });
      this.retryTimer = setTimeout(() => this.connect(), wait);
    };
  }

  /** A connection can die without closing (a phone going to sleep). Notice, and reconnect. */
  private startPinging(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastHeard > 45_000) {
        ws.close();
        ws.onclose?.(new CloseEvent('close'));
        return;
      }
      ws.send(JSON.stringify({ t: 'ping' } satisfies ClientMsg));
    }, 15_000);
  }

  private onMessage(msg: ServerMsg): void {
    switch (msg.t) {
      case 'welcome':
        this.resuming = false;
        this.seat = { code: msg.code, token: msg.token, savedAt: Date.now() };
        saveSeat(this.seat);
        this.seeds.open(msg.code);
        return;
      case 'lobby':
        this.set({ lobby: msg.lobby });
        return;
      case 'match':
        this.state.match?.dispose();
        this.set({
          match: new NetworkController(msg, (m) => this.send(m), { equity: this.equity, mySeedFor: this.seeds.lookup }),
        });
        return;
      case 'replay':
        this.state.match?.viewer.replay(msg.msgs);
        return;
      case 'table':
        this.state.match?.receive(msg.m);
        return;
      case 'presence':
        this.state.match?.viewer.setAway(msg.seat, msg.away);
        return;
      case 'commit': {
        const { seed } = this.seeds.seedFor(msg.commitment);
        this.send({ t: 'seed', seed, for: msg.commitment });
        return;
      }
      case 'seed-ok':
        this.seeds.confirm(msg.for);
        return;
      case 'error':
        this.onError(msg);
        return;
      case 'pong':
        return;
    }
  }

  private onError(msg: Extract<ServerMsg, { t: 'error' }>): void {
    switch (msg.code) {
      case 'move':
      case 'rate':
        this.state.match?.restorePrompt();
        if (msg.code === 'move') this.set({ error: msg.message });
        return;
      case 'replaced':
        this.set({ replaced: true, connection: 'idle', error: msg.message });
        return;
      case 'bad-token':
      case 'no-room':
        if (this.resuming) {
          // The seat we held is gone: the table closed, or we were away from the lobby too long.
          this.resuming = false;
          saveSeat(null);
          this.seat = null;
          this.state.match?.dispose();
          this.set({ lobby: null, match: null, error: "That table isn't there any more. Start a new one, or join with a code." });
          return;
        }
        this.set({ error: msg.message });
        return;
      default:
        this.set({ error: msg.message });
    }
  }
}
