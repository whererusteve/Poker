import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  CryptoRandomSource,
  FAIRNESS_SCHEME,
  commitTo,
  deckFromSeeds,
  newServerSeed,
  randomInt,
  shuffle,
  type Deal,
  type Dealer,
  type FairnessRecord,
  type RandomSource,
} from '@poker/engine';
import {
  MAX_SEATS,
  MatchRunner,
  NAME_MAX,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  realScheduler,
  type Audience,
  type ClientMsg,
  type Content,
  type Contestant,
  type ErrorCode,
  type LobbyState,
  type RoomSettings,
  type Scheduler,
  type ServerMsg,
  type TableMsg,
} from '@poker/game';

/**
 * Private tables. Each room has a six-letter code that friends type in (or
 * open as a link) to sit down. The room keeps the lobby, starts the match,
 * passes moves to the dealer (MatchRunner) and sends each player only what
 * their seat is allowed to see.
 *
 * Nothing here knows about the network: a player's connection is anything
 * with `send` and `close`. That keeps the room easy to test.
 */

export interface Conn {
  send(msg: ServerMsg): void;
  close(): void;
}

// --- Online fairness: commit ahead ------------------------------------------------

/**
 * The online dealer. The fingerprint (commitment) of each hand's secret seed
 * goes out one hand early, so every player's device can answer with its own
 * random seed before the cards are shuffled. The shuffle mixes the secret
 * seed with every seed that came back, in seat order.
 *
 * So the dealer is locked in before it sees the players' seeds, and the
 * players can't predict the deck because they never see the secret seed until
 * the match is over. Each device later checks that its own seed was used.
 */
export class CommitAheadDealer implements Dealer {
  private next = CommitAheadDealer.fresh();
  constructor(private readonly announce: (commitment: string) => void) {}

  private static fresh() {
    const serverSeed = newServerSeed();
    return { serverSeed, commitment: commitTo(serverSeed), seeds: new Map<number, string>() };
  }

  /** The fingerprint of the next hand's secret seed. */
  get commitment(): string {
    return this.next.commitment;
  }

  /** A seat's seed for the next hand. Only the first one counts, and only for the current fingerprint. */
  contribute(seat: number, forCommitment: string, seed: string): boolean {
    if (forCommitment !== this.next.commitment || this.next.seeds.has(seat)) return false;
    this.next.seeds.set(seat, seed);
    return true;
  }

  hasSeedFrom(seat: number): boolean {
    return this.next.seeds.has(seat);
  }

  deal(handId: string): Deal {
    const { serverSeed, commitment, seeds } = this.next;
    const clientSeeds = [...seeds.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s);
    const fairness: FairnessRecord = { scheme: FAIRNESS_SCHEME, serverSeed, clientSeeds, handId, commitment };
    const deck = deckFromSeeds(fairness);
    this.next = CommitAheadDealer.fresh();
    this.announce(this.next.commitment);
    return { deck, fairness };
  }
}

// --- Rooms ------------------------------------------------------------------------

export interface Player {
  id: string;
  token: string;
  name: string;
  conn: Conn | null;
  /** When the connection dropped, for the lobby's grace period. */
  awaySince: number | null;
  /** Left the room in the middle of a match: folded for until it ends. */
  left: boolean;
}

interface Match {
  runner: MatchRunner;
  dealer: CommitAheadDealer;
  contestants: Contestant[];
  /** Player id → table seat. */
  seats: Map<string, number>;
  /** Everything the dealer said, and who to, so a player who reconnects can catch up. */
  log: { to: Audience; msg: TableMsg }[];
  started: boolean;
  startTimer: unknown;
}

export interface RoomOptions {
  content: Content;
  scheduler?: Scheduler;
  /** Multiplier for every pause in the match. 0 = none (tests). */
  pace?: number;
  /** Randomness for picking bots and seats (never for the deck). */
  rng?: RandomSource;
}

/** How long the first hand waits for every device's seed. */
export const FIRST_DEAL_WAIT_MS = 3000;

export class RoomError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}

const hex = (bytes: number) => randomBytes(bytes).toString('hex');

export function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export class Room {
  readonly code: string;
  readonly createdAt: number;
  settings: RoomSettings;
  players: Player[] = [];
  hostId = '';
  /** Last time anyone in the room was connected. */
  lastActive: number;
  private match: Match | null = null;
  private readonly options: RoomOptions;
  private readonly scheduler: Scheduler;
  private readonly rng: RandomSource;
  private closed = false;

  constructor(code: string, settings: RoomSettings, options: RoomOptions) {
    this.code = code;
    this.settings = settings;
    this.options = options;
    this.scheduler = options.scheduler ?? realScheduler;
    this.rng = options.rng ?? new CryptoRandomSource();
    this.createdAt = this.scheduler.now();
    this.lastActive = this.createdAt;
  }

  get status(): 'lobby' | 'playing' {
    return this.match ? 'playing' : 'lobby';
  }

  get connectedCount(): number {
    return this.players.filter((p) => p.conn).length;
  }

  // --- Joining and leaving ----------------------------------------------------------

  /**
   * A new player at the table. In the lobby they wait for the deal. During a
   * game they sit down straight away, are dealt in from the next hand with the
   * starting stack, and post a big blind to join.
   */
  add(name: string, conn: Conn): Player {
    const m = this.match;
    if (m ? m.runner.seatCount >= MAX_SEATS : this.players.length >= MAX_SEATS) {
      throw new RoomError('room-full', m ? 'Every seat at this table is taken until this game ends.' : 'This table is full.');
    }
    const player: Player = { id: hex(6), token: hex(16), name: this.uniqueName(name), conn: null, awaySince: null, left: false };
    if (m) {
      const seat = m.runner.seat({ profile: null, name: player.name });
      if (seat === null) throw new RoomError('in-progress', 'This game is just finishing. Try again in a moment.');
      m.seats.set(player.id, seat);
    }
    this.players.push(player);
    if (!this.hostId) this.hostId = player.id;
    this.attach(player, conn);
    return player;
  }

  /** Back after a dropped connection (or a page reload), with the token from `welcome`. */
  resume(token: string, conn: Conn): Player {
    const player = this.players.find((p) => sameToken(p.token, token));
    if (!player || player.left) throw new RoomError('bad-token', "That seat isn't held for you any more. Join the table again.");
    this.attach(player, conn);
    return player;
  }

  private attach(player: Player, conn: Conn): void {
    const old = player.conn;
    player.conn = conn;
    player.awaySince = null;
    this.lastActive = this.scheduler.now();
    if (old && old !== conn) {
      old.send({ t: 'error', code: 'replaced', message: 'You opened this table somewhere else.' });
      old.close();
    }
    conn.send({ t: 'welcome', code: this.code, token: player.token, playerId: player.id });
    this.broadcastLobby();
    const m = this.match;
    const seat = m?.seats.get(player.id);
    if (m && seat !== undefined) {
      conn.send(this.matchIntro(m, seat));
      const missed = m.log.filter((e) => (e.to === 'all' || e.to === seat) && e.msg.t !== 'prompt' && e.msg.t !== 'bubble').map((e) => e.msg);
      conn.send({ t: 'replay', msgs: missed });
      conn.send({ t: 'commit', commitment: m.dealer.commitment });
      for (const p of this.players) {
        const s = m.seats.get(p.id);
        if (s !== undefined && p !== player && (!p.conn || p.left)) conn.send({ t: 'presence', seat: s, away: true });
      }
      const prompt = m.runner.currentPrompt(seat);
      if (prompt) conn.send({ t: 'table', m: prompt });
      this.sendSeats(m, { t: 'presence', seat, away: false }, player);
    }
  }

  /** A connection closed. The seat is kept: in the lobby for a grace period, in a match until it ends. */
  disconnect(player: Player, conn: Conn): void {
    if (player.conn !== conn) return;
    player.conn = null;
    player.awaySince = this.scheduler.now();
    this.markAway(player);
    this.broadcastLobby();
  }

  /** The player chose to leave. Their connection stays open, but no longer belongs to this table. */
  leave(player: Player): void {
    player.conn = null;
    if (this.match?.seats.has(player.id)) {
      player.left = true;
      this.markAway(player);
    } else {
      this.remove(player);
    }
    this.broadcastLobby();
  }

  private markAway(player: Player): void {
    const m = this.match;
    const seat = m?.seats.get(player.id);
    if (!m || seat === undefined) return;
    this.sendSeats(m, { t: 'presence', seat, away: true }, player);
    m.runner.nudge(seat);
  }

  private remove(player: Player): void {
    this.players = this.players.filter((p) => p !== player);
    if (this.hostId === player.id) this.hostId = (this.players.find((p) => p.conn) ?? this.players[0])?.id ?? '';
  }

  private uniqueName(name: string): string {
    const atTable = this.match?.runner.setup.contestants.map((c) => c.name) ?? [];
    const taken = new Set([...this.players.map((p) => p.name), ...atTable].map((n) => n.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      const suffix = ` ${n}`;
      const candidate = Array.from(name).slice(0, NAME_MAX - suffix.length).join('').trim() + suffix;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  // --- What players ask for ---------------------------------------------------------

  handle(player: Player, msg: ClientMsg): void {
    this.lastActive = this.scheduler.now();
    switch (msg.t) {
      case 'settings':
        this.requireHost(player);
        if (this.match) throw new RoomError('in-progress', 'Settings can change between games.');
        this.settings = msg.settings;
        this.broadcastLobby();
        return;
      case 'start':
        this.requireHost(player);
        this.start();
        return;
      case 'act': {
        const m = this.match;
        const seat = m?.seats.get(player.id);
        if (!m || seat === undefined) throw new RoomError('move', 'There is no game on.');
        const problem = m.runner.act(seat, msg.action);
        if (problem) throw new RoomError('move', problem);
        return;
      }
      case 'seed': {
        const m = this.match;
        const seat = m?.seats.get(player.id);
        if (!m || seat === undefined) return;
        if (m.dealer.contribute(seat, msg.for, msg.seed)) {
          player.conn?.send({ t: 'seed-ok', for: msg.for });
          this.maybeDealFirst(m);
        }
        return;
      }
      case 'leave':
        this.leave(player);
        return;
      default:
        return;
    }
  }

  private requireHost(player: Player): void {
    if (player.id !== this.hostId) throw new RoomError('not-host', 'Only the host can do that.');
  }

  // --- The match --------------------------------------------------------------------

  private start(): void {
    if (this.match) throw new RoomError('in-progress', 'The game has already started.');
    const people = this.players.filter((p) => p.conn);
    const room = MAX_SEATS - people.length;
    const botCount = Math.min(this.settings.bots, room);
    if (people.length + botCount < 2) throw new RoomError('not-ready', 'You need at least two players. Invite a friend or add a bot.');
    // Players who aren't here when the game starts sit this one out.
    for (const p of this.players.filter((q) => !q.conn)) this.remove(p);

    const names = new Set(people.map((p) => p.name.toLowerCase()));
    const bots = shuffle(this.options.content.bots.filter((b) => !names.has(b.name.toLowerCase())), this.rng).slice(0, botCount);
    const entrants: { player: Player | null; contestant: Contestant }[] = [
      ...people.map((p) => ({ player: p, contestant: { profile: null, name: p.name } as Contestant })),
      ...bots.map((b) => ({ player: null, contestant: { profile: b, name: b.name } as Contestant })),
    ];
    // Seats are drawn at random, like cards for the seats at a home game.
    const seated = shuffle(entrants, this.rng);
    const contestants = seated.map((e) => e.contestant);
    const seats = new Map<string, number>();
    seated.forEach((e, i) => e.player && seats.set(e.player.id, i));

    const m: Match = {
      runner: null as unknown as MatchRunner,
      dealer: null as unknown as CommitAheadDealer,
      contestants,
      seats,
      log: [],
      started: false,
      startTimer: null,
    };
    m.dealer = new CommitAheadDealer((commitment) => this.sendSeats(m, { t: 'commit', commitment }));
    const pace = this.options.pace ?? 1;
    m.runner = new MatchRunner(
      { kind: 'online', contestants, startingStack: this.settings.startingStack, speed: this.settings.speed },
      {
        scheduler: this.scheduler,
        dealer: m.dealer,
        pace: () => pace,
        shotClock: () => this.settings.shotClock,
        reveal: 'end',
        isAway: (seat) => {
          const p = this.players.find((q) => seats.get(q.id) === seat);
          return !p || !p.conn || p.left;
        },
      },
      (to, msg) => this.fromDealer(m, to, msg),
    );
    this.match = m;
    this.broadcastLobby();
    for (const p of people) p.conn?.send(this.matchIntro(m, seats.get(p.id)!));
    this.sendSeats(m, { t: 'commit', commitment: m.dealer.commitment });
    // Deal once every device has sent its seed for the first hand, or after a short wait.
    m.startTimer = this.scheduler.setTimeout(() => this.dealFirst(m), FIRST_DEAL_WAIT_MS * Math.min(1, pace || 0.1));
    this.maybeDealFirst(m);
  }

  private maybeDealFirst(m: Match): void {
    if (m.started) return;
    const waiting = this.players.some((p) => {
      const seat = m.seats.get(p.id);
      return seat !== undefined && p.conn && !m.dealer.hasSeedFrom(seat);
    });
    if (!waiting) this.dealFirst(m);
  }

  private dealFirst(m: Match): void {
    if (m.started || this.match !== m) return;
    m.started = true;
    if (m.startTimer !== null) this.scheduler.clearTimeout(m.startTimer);
    m.runner.start();
  }

  private matchIntro(m: Match, seat: number): ServerMsg {
    return {
      t: 'match',
      contestants: m.contestants,
      startingStack: this.settings.startingStack,
      speed: this.settings.speed,
      shotClock: this.settings.shotClock,
      seat,
    };
  }

  /** The dealer said something: pass it on to the right people, and keep a copy for anyone who reconnects. */
  private fromDealer(m: Match, to: Audience, msg: TableMsg): void {
    m.log.push({ to, msg });
    if (to === 'all') {
      this.sendSeats(m, { t: 'table', m: msg });
    } else {
      const player = this.players.find((p) => m.seats.get(p.id) === to);
      player?.conn?.send({ t: 'table', m: msg });
    }
    if (msg.t === 'over') this.endMatch(m);
  }

  private endMatch(m: Match): void {
    if (this.match !== m) return;
    m.runner.dispose();
    this.match = null;
    for (const p of this.players.filter((q) => q.left || !q.conn)) this.remove(p);
    this.broadcastLobby();
  }

  /** Send to everyone seated in the match, except `except`. */
  private sendSeats(m: Match, msg: ServerMsg, except?: Player): void {
    for (const p of this.players) {
      if (p !== except && m.seats.has(p.id) && !p.left) p.conn?.send(msg);
    }
  }

  // --- The lobby ----------------------------------------------------------------------

  lobbyFor(viewer: Player): LobbyState {
    return {
      code: this.code,
      status: this.status,
      settings: this.settings,
      players: this.players
        .filter((p) => !p.left)
        .map((p) => ({ id: p.id, name: p.name, host: p.id === this.hostId, connected: p.conn !== null, you: p === viewer })),
    };
  }

  private broadcastLobby(): void {
    if (this.closed) return;
    for (const p of this.players) p.conn?.send({ t: 'lobby', lobby: this.lobbyFor(p) });
  }

  // --- Housekeeping -------------------------------------------------------------------

  /** Drop lobby players whose connection has been gone longer than `graceMs`. */
  sweep(now: number, graceMs: number): void {
    if (this.match) return;
    const gone = this.players.filter((p) => !p.conn && p.awaySince !== null && now - p.awaySince > graceMs);
    if (gone.length === 0) return;
    for (const p of gone) this.remove(p);
    this.broadcastLobby();
  }

  get isEmpty(): boolean {
    return this.players.length === 0;
  }

  close(): void {
    this.closed = true;
    if (this.match) {
      if (this.match.startTimer !== null) this.scheduler.clearTimeout(this.match.startTimer);
      this.match.runner.dispose();
      this.match = null;
    }
    for (const p of this.players) p.conn?.close();
    this.players = [];
  }
}

// --- All the rooms on this server ---------------------------------------------------------

export interface HubLimits {
  maxRooms: number;
  /** Lobby players who drop out get this long to come back. */
  lobbyGraceMs: number;
  /** A room nobody is connected to is closed after this long. */
  idleMs: number;
  /** No room lives longer than this. */
  maxAgeMs: number;
}

export const DEFAULT_LIMITS: HubLimits = {
  maxRooms: 500,
  lobbyGraceMs: 60_000,
  idleMs: 10 * 60_000,
  maxAgeMs: 24 * 60 * 60_000,
};

export class Hub {
  readonly rooms = new Map<string, Room>();
  readonly limits: HubLimits;
  private readonly options: RoomOptions;
  private readonly scheduler: Scheduler;
  private readonly codeRng = new CryptoRandomSource();

  constructor(options: RoomOptions, limits: Partial<HubLimits> = {}) {
    this.options = options;
    this.scheduler = options.scheduler ?? realScheduler;
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  create(name: string, settings: RoomSettings, conn: Conn): { room: Room; player: Player } {
    if (this.rooms.size >= this.limits.maxRooms) throw new RoomError('server-full', 'This server has as many tables as it can take. Try again later.');
    let code = '';
    do {
      code = Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_CODE_ALPHABET[randomInt(this.codeRng, ROOM_CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code, settings, this.options);
    this.rooms.set(code, room);
    return { room, player: room.add(name, conn) };
  }

  find(code: string): Room {
    const room = this.rooms.get(code);
    if (!room) throw new RoomError('no-room', "There's no table with that code. Check the letters and try again.");
    return room;
  }

  /** Close rooms nobody uses any more. Run this every minute or so. */
  sweep(): void {
    const now = this.scheduler.now();
    for (const [code, room] of this.rooms) {
      room.sweep(now, this.limits.lobbyGraceMs);
      const idle = room.connectedCount === 0 && now - room.lastActive > this.limits.idleMs;
      if (room.isEmpty || idle || now - room.createdAt > this.limits.maxAgeMs) {
        room.close();
        this.rooms.delete(code);
      }
    }
  }

  get playerCount(): number {
    let n = 0;
    for (const room of this.rooms.values()) n += room.connectedCount;
    return n;
  }

  close(): void {
    for (const room of this.rooms.values()) room.close();
    this.rooms.clear();
  }
}
