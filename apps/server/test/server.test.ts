import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { get as httpGet, request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CryptoRandomSource, newClientSeed, randomInt, type Action } from '@poker/engine';
import { DEFAULT_ROOM_SETTINGS, Viewer, loadContent, type RoomSettings, type ServerMsg, type TableMsg } from '@poker/game';
import { createGameServer, type GameServer } from '../src/server';
import { CommitAheadDealer } from '../src/room';
import { homeAddresses } from '../src/network';
import { resolveInside } from '../src/static';

const contentDir = new URL('../../../content/', import.meta.url);
const CONTENT = loadContent(readFileSync(new URL('bots.yaml', contentDir), 'utf8'), readFileSync(new URL('ladder.yaml', contentDir), 'utf8'));
if (!CONTENT.ok) throw new Error(CONTENT.problems.join('\n'));

// A tiny built game, and a secret file next to it that must never be served.
const site = mkdtempSync(path.join(tmpdir(), 'poker-static-'));
const root = path.join(site, 'dist');
mkdirSync(path.join(root, 'assets'), { recursive: true });
writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>Poker</title>');
writeFileSync(path.join(root, 'assets', 'app-abc123.js'), 'console.log(1)');
writeFileSync(path.join(site, 'secret.txt'), 'TOP SECRET');

let game: GameServer;
let port = 0;
/** Matches run with no pauses at all in tests, far faster than people play, so this one has no rate limit. */
let fast: GameServer;
let fastPort = 0;

beforeAll(async () => {
  game = createGameServer({ content: CONTENT.content, staticDir: root, pace: 0 });
  port = await game.listen(0, '127.0.0.1');
  fast = createGameServer({ content: CONTENT.content, staticDir: null, pace: 0, limits: { burst: 100_000, perSecond: 100_000 } });
  fastPort = await fast.listen(0, '127.0.0.1');
});
afterAll(async () => {
  await game.close();
  await fast.close();
});

// --- A test player ------------------------------------------------------------------

type Of<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

class Client {
  readonly ws: WebSocket;
  readonly msgs: ServerMsg[] = [];
  private cursor = 0;
  private wake: (() => void) | null = null;
  readonly closed: Promise<number>;

  constructor(headers: Record<string, string> = {}, to = port) {
    this.ws = new WebSocket(`ws://127.0.0.1:${to}/ws`, { headers });
    this.ws.on('message', (data) => {
      this.msgs.push(JSON.parse(data.toString()) as ServerMsg);
      this.onMessage(this.msgs[this.msgs.length - 1]!);
      this.wake?.();
    });
    this.closed = new Promise((resolve) => this.ws.on('close', (code) => resolve(code)));
  }

  protected onMessage(_m: ServerMsg): void {}

  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) return resolve();
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(msg: unknown): void {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  /** The next message of this type (after the last one waited for). */
  async next<T extends ServerMsg['t']>(t: T, ms = 5000): Promise<Of<T>> {
    const deadline = Date.now() + ms;
    for (;;) {
      for (let i = this.cursor; i < this.msgs.length; i++) {
        if (this.msgs[i]!.t === t) {
          this.cursor = i + 1;
          return this.msgs[i] as Of<T>;
        }
      }
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`No "${t}" message. Got: ${this.msgs.slice(-5).map((m) => m.t).join(', ')}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  close(): void {
    this.ws.close();
  }
}

async function open(headers?: Record<string, string>): Promise<Client> {
  const c = new Client(headers);
  await c.opened();
  return c;
}

const settings = (s: Partial<RoomSettings> = {}): RoomSettings => ({ ...DEFAULT_ROOM_SETTINGS, ...s });

/** A player who plays on their own: sends a seed for every hand, and acts whenever it's their turn. */
class Player extends Client {
  viewer: Viewer | null = null;
  seat = -1;
  readonly seeds = new Map<string, string>();
  /** Seeds the server said it took. Only these are checked against the reveal. */
  readonly confirmed = new Set<string>();
  readonly seen: TableMsg[] = [];
  readonly rng = new CryptoRandomSource();
  autoplay = true;
  acted = 0;

  protected override onMessage(m: ServerMsg): void {
    switch (m.t) {
      case 'match':
        this.seat = m.seat;
        this.viewer?.dispose();
        this.viewer = new Viewer(m.contestants, m.startingStack, m.seat, { mySeedFor: (c) => (this.seeds.has(c) ? { seed: this.seeds.get(c)!, confirmed: this.confirmed.has(c) } : null), pace: () => 0 });
        break;
      case 'commit':
        if (!this.seeds.has(m.commitment)) {
          const seed = newClientSeed();
          this.seeds.set(m.commitment, seed);
          this.send({ t: 'seed', seed, for: m.commitment });
        }
        break;
      case 'seed-ok':
        this.confirmed.add(m.for);
        break;
      case 'replay':
        this.seen.push(...m.msgs);
        this.viewer!.replay(m.msgs);
        break;
      case 'table':
        this.seen.push(m.m);
        this.viewer!.receive(m.m);
        break;
      default:
        break;
    }
    const state = this.viewer?.getState();
    if (this.autoplay && state?.prompt) {
      this.send({ t: 'act', action: this.choose(state.prompt.legal, state.seats[this.seat]!.stack) });
      this.viewer!.clearPrompt();
      this.acted++;
    }
  }

  private choose(legal: NonNullable<ReturnType<Viewer['getState']>['prompt']>['legal'], stack: number): Action {
    const roll = randomInt(this.rng, 100);
    if (legal.canBetOrRaise && roll < 15) return { type: 'allIn' };
    if (legal.canBetOrRaise && roll < 30) return { type: legal.aggressiveVerb, to: legal.minTo };
    if (legal.canCheck) return { type: 'check' };
    if (legal.toCall <= stack * 0.5 || roll < 50) return { type: 'call' };
    return { type: 'fold' };
  }
}

async function openPlayer(): Promise<Player> {
  const c = new Player({}, fastPort);
  await c.opened();
  return c;
}

async function until(ok: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Wait until a player's screen shows the match is over. */
async function untilOver(p: Player, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!p.seen.some((m) => m.t === 'over')) {
    if (Date.now() > deadline) throw new Error(`Match didn't finish (${p.seen.length} messages seen) errors=${JSON.stringify(p.msgs.filter((m) => m.t === 'error'))} last=${JSON.stringify(p.seen.slice(-4))}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

// --- The tests ------------------------------------------------------------------------

describe('rooms and invite codes', () => {
  it('creates a table with a six-letter code, and a friend joins with it', async () => {
    const host = await open();
    host.send({ t: 'create', name: 'Riley', settings: settings() });
    const welcome = await host.next('welcome');
    expect(welcome.code).toMatch(/^[BCDFGHJKLMNPQRSTVWXYZ2-9]{6}$/);
    expect(welcome.token).toMatch(/^[0-9a-f]{32}$/);

    const friend = await open();
    friend.send({ t: 'join', code: welcome.code.toLowerCase(), name: 'Riley' });
    await friend.next('welcome');
    const lobby = (await friend.next('lobby')).lobby;
    expect(lobby.players.map((p) => p.name)).toEqual(['Riley', 'Riley 2']);
    expect(lobby.players.map((p) => p.host)).toEqual([true, false]);
    expect(lobby.players.map((p) => p.you)).toEqual([false, true]);
    // The host hears about the friend too.
    let hostView = (await host.next('lobby')).lobby;
    while (hostView.players.length < 2) hostView = (await host.next('lobby')).lobby;
    expect(hostView.players[1]!.name).toBe('Riley 2');
    host.close();
    friend.close();
  });

  it('cleans names: no control characters, no right-to-left tricks, 16 characters at most', async () => {
    const c = await open();
    c.send({ t: 'create', name: '  ‮Sam\u0000​   the   Great Destroyer of Worlds', settings: settings() });
    const lobby = (await c.next('lobby')).lobby;
    expect(lobby.players[0]!.name).toBe('Sam the Great De');
    c.close();
  });

  it('turns away wrong codes, wrong tokens and messages it does not understand', async () => {
    const c = await open();
    c.send({ t: 'join', code: 'ZZZZZZ', name: 'Eve' });
    expect((await c.next('error')).code).toBe('no-room');
    c.send({ t: 'join', code: '0OOOO0', name: 'Eve' });
    expect((await c.next('error')).code).toBe('bad-message');
    c.send('not json');
    expect((await c.next('error')).code).toBe('bad-message');
    c.send({ t: 'act', action: { type: 'raise', to: -5 } });
    expect((await c.next('error')).code).toBe('bad-message');
    c.send({ t: 'act', action: { type: 'check' } });
    expect((await c.next('error')).code).toBe('no-room');
    c.send({ t: 'ping' });
    await c.next('pong');

    const host = await open();
    host.send({ t: 'create', name: 'Host', settings: settings() });
    const { code } = await host.next('welcome');
    c.send({ t: 'resume', code, token: 'f'.repeat(32) });
    expect((await c.next('error')).code).toBe('bad-token');
    host.close();
    c.close();
  });

  it('closes a connection that keeps guessing codes', async () => {
    const c = await open();
    for (let i = 0; i < 20; i++) c.send({ t: 'join', code: 'QQQQQQ', name: 'Guesser' });
    expect(await c.closed).toBe(1008);
  });

  it('closes a connection that sends something huge', async () => {
    const c = await open();
    c.send(JSON.stringify({ t: 'ping', pad: 'x'.repeat(10_000) }));
    expect(await c.closed).toBe(1009);
  });

  it('throttles a connection that floods the server', async () => {
    const c = await open();
    for (let i = 0; i < 45; i++) c.send({ t: 'ping' });
    expect((await c.next('error')).code).toBe('rate');
    c.close();
  });

  it('lets only the host change settings and start, and needs two players', async () => {
    const host = await open();
    host.send({ t: 'create', name: 'Host', settings: settings() });
    const { code } = await host.next('welcome');
    host.send({ t: 'start' });
    expect((await host.next('error')).code).toBe('not-ready');

    const guest = await open();
    guest.send({ t: 'join', code, name: 'Guest' });
    await guest.next('welcome');
    guest.send({ t: 'start' });
    expect((await guest.next('error')).code).toBe('not-host');
    guest.send({ t: 'settings', settings: settings({ bots: 3 }) });
    expect((await guest.next('error')).code).toBe('not-host');

    host.send({ t: 'settings', settings: settings({ speed: 'hyper', bots: 2 }) });
    let lobby = (await guest.next('lobby')).lobby;
    while (lobby.settings.bots !== 2) lobby = (await guest.next('lobby')).lobby;
    expect(lobby.settings.speed).toBe('hyper');
    host.close();
    guest.close();
  });

  it('refuses web pages from other sites, and addresses other than /ws', async () => {
    const evil = new Client({ Origin: 'https://evil.example' });
    await expect(evil.opened()).rejects.toThrow(/403/);
    const ok = await open({ Origin: `http://127.0.0.1:${port}` });
    ok.close();
    const wrongPath = new WebSocket(`ws://127.0.0.1:${port}/other`);
    await expect(new Promise((_, reject) => wrongPath.once('error', reject))).rejects.toThrow(/404/);
  });

  it('moves a seat to the newest tab, and tells the old one', async () => {
    const first = await open();
    first.send({ t: 'create', name: 'Ana', settings: settings() });
    const welcome = await first.next('welcome');
    const second = await open();
    second.send({ t: 'resume', code: welcome.code, token: welcome.token });
    expect((await second.next('welcome')).playerId).toBe(welcome.playerId);
    expect((await first.next('error')).code).toBe('replaced');
    expect(await first.closed).toBe(1000);
    second.close();
  });

  it('lets a lobby player leave, and passes the host on', async () => {
    const host = await open();
    host.send({ t: 'create', name: 'Host', settings: settings() });
    const { code } = await host.next('welcome');
    const guest = await open();
    guest.send({ t: 'join', code, name: 'Guest' });
    await guest.next('welcome');
    host.send({ t: 'leave' });
    let lobby = (await guest.next('lobby')).lobby;
    while (lobby.players.length !== 1) lobby = (await guest.next('lobby')).lobby;
    expect(lobby.players[0]).toMatchObject({ name: 'Guest', host: true, you: true });
    guest.close();
    host.close();
  });
});

describe('an online match', () => {
  it('plays a whole match: three people and two bots, each seeing only their own cards, every deal checking out', async () => {
    const [a, b, c] = await Promise.all([openPlayer(), openPlayer(), openPlayer()]);
    a.send({ t: 'create', name: 'Ana', settings: settings({ speed: 'hyper', bots: 2, startingStack: 1000 }) });
    const { code } = await a.next('welcome');
    b.send({ t: 'join', code, name: 'Ben' });
    c.send({ t: 'join', code, name: 'Cy' });
    await Promise.all([b.next('welcome'), c.next('welcome')]);
    a.send({ t: 'start' });

    const players = [a, b, c];
    await Promise.all(players.map((p) => untilOver(p)));

    const seats = players.map((p) => p.seat);
    expect(new Set(seats).size).toBe(3);
    for (const p of players) {
      const state = p.viewer!.getState();
      expect(state.status).toBe('match-over');
      // Seeds are revealed once, at the very end, just before the result.
      const reveals = p.seen.flatMap((m, i) => (m.t === 'reveal' ? [i] : []));
      expect(reveals).toHaveLength(1);
      expect(p.seen[reveals[0]! + 1]?.t).toBe('over');
      // Every hand: the seed matches its fingerprint, my cards and the board match the deck,
      // and my device's seed went into the shuffle.
      expect(state.history.length).toBeGreaterThan(0);
      for (const h of state.history) {
        expect(h.reveal?.ok, `hand ${h.handNumber}: ${JSON.stringify(h.reveal?.checks)}`).toBe(true);
        expect(h.reveal!.checks.some((x) => x.label.includes('seed went into'))).toBe(true);
      }
      // Private messages: one pair of cards a hand, which the checks above matched to my seat's place in the deal.
      const perHand = new Map<number, number>();
      let handNo = 0;
      for (const m of p.seen) {
        if (m.t === 'hand') handNo = m.handNumber;
        if (m.t === 'cards') perHand.set(handNo, (perHand.get(handNo) ?? 0) + 1);
      }
      expect([...perHand.values()].every((n) => n === 1)).toBe(true);
      expect(state.history.every((h) => h.reveal!.checks.some((x) => /your cards/i.test(x.label)) || !perHand.has(h.handNumber))).toBe(true);
      // Everyone agrees on the final standings.
      expect(state.standings.map((s) => s.place).sort()).toEqual([1, 2, 3, 4, 5]);
    }
    expect(a.viewer!.getState().standings).toEqual(b.viewer!.getState().standings);
    expect(b.viewer!.getState().standings).toEqual(c.viewer!.getState().standings);

    // Back to the lobby, ready for another.
    const lastLobby = () => a.msgs.filter((m): m is Of<'lobby'> => m.t === 'lobby').pop()!.lobby;
    await until(() => lastLobby().status === 'lobby');
    expect(lastLobby().players).toHaveLength(3);
    players.forEach((p) => p.close());
  }, 90_000);

  it('holds a seat for a player whose connection drops, and catches them up when they come back', async () => {
    const a = await openPlayer();
    const b = await openPlayer();
    a.send({ t: 'create', name: 'Ana', settings: settings({ speed: 'hyper', bots: 1, startingStack: 1000 }) });
    const welcome = await a.next('welcome');
    b.send({ t: 'join', code: welcome.code, name: 'Ben' });
    await b.next('welcome');
    a.send({ t: 'start' });
    await b.next('match');
    // Let a few hands go by, then Ana's connection drops.
    while (b.seen.filter((m) => m.t === 'hand').length < 3) await new Promise((r) => setTimeout(r, 10));
    const seat = a.seat;
    const cardsBefore = a.seen.filter((m) => m.t === 'cards').length;
    a.ws.terminate();
    const away = await b.next('presence');
    expect(away).toEqual({ t: 'presence', seat, away: true });

    // Ana comes back on a new connection with her token.
    const again = await openPlayer();
    for (const [k, v] of a.seeds) again.seeds.set(k, v);
    for (const k of a.confirmed) again.confirmed.add(k);
    again.send({ t: 'resume', code: welcome.code, token: welcome.token });
    const match = await again.next('match');
    expect(match.seat).toBe(seat);
    const replay = await again.next('replay');
    // The catch-up has Ana's own cards from before she dropped, and nobody else's.
    const cards = replay.msgs.filter((m) => m.t === 'cards');
    expect(cards.length).toBeGreaterThanOrEqual(cardsBefore);
    expect(replay.msgs.some((m) => m.t === 'prompt' || m.t === 'bubble')).toBe(false);
    await again.next('commit');
    const back = await b.next('presence');
    expect(back).toEqual({ t: 'presence', seat, away: false });

    await Promise.all([untilOver(again), untilOver(b)]);
    expect(again.viewer!.getState().status).toBe('match-over');
    expect(again.viewer!.getState().standings).toEqual(b.viewer!.getState().standings);
    again.close();
    b.close();
  }, 90_000);

  it('lets a friend join a game under way: they post a big blind, play, and finish in the standings', async () => {
    const a = await openPlayer();
    const b = await openPlayer();
    a.send({ t: 'create', name: 'Ana', settings: settings({ speed: 'hyper', bots: 1, startingStack: 1000 }) });
    const { code } = await a.next('welcome');
    b.send({ t: 'join', code, name: 'Ben' });
    await b.next('welcome');
    a.send({ t: 'start' });
    await b.next('match');
    await until(() => b.seen.filter((m) => m.t === 'hand').length >= 2, 30_000);

    const late = await openPlayer();
    late.send({ t: 'join', code, name: 'Ana' });
    await late.next('welcome');
    const match = await late.next('match');
    expect(match.seat).toBe(3);
    // A name already at the table gets a number.
    const seated = (await late.next('replay')).msgs.find((m) => m.t === 'seated');
    expect(seated).toMatchObject({ t: 'seated', seat: 3, contestant: { name: 'Ana 2', profile: null }, stack: 1000 });
    await late.next('commit');
    expect(b.seen.some((m) => m.t === 'seated' && m.seat === 3)).toBe(true);

    await Promise.all([untilOver(a), untilOver(b), untilOver(late)]);
    const first = late.seen.findIndex((m) => m.t === 'hand' && m.tableSeats.includes(3));
    expect(first).toBeGreaterThan(-1);
    const hand = late.seen[first] as Extract<TableMsg, { t: 'hand' }>;
    const mine = late.seen.slice(first).find((m) => m.t === 'event' && m.e.type === 'blind' && m.e.seat === hand.tableSeats.indexOf(3));
    expect(mine && mine.t === 'event' && mine.e.type === 'blind' && ['post', 'big'].includes(mine.e.blind)).toBe(true);
    for (const p of [a, b, late]) {
      const state = p.viewer!.getState();
      expect(state.standings.map((x) => x.place).sort()).toEqual([1, 2, 3, 4]);
      expect(state.history.every((h) => h.reveal?.ok)).toBe(true);
    }
    expect(late.viewer!.getState().standings).toEqual(a.viewer!.getState().standings);
    [a, b, late].forEach((p) => p.close());
  }, 90_000);

  it('turns a friend away when every seat is taken mid-game', async () => {
    const a = await openPlayer();
    const b = await openPlayer();
    a.send({ t: 'create', name: 'Ana', settings: settings({ bots: 7 }) });
    const { code } = await a.next('welcome');
    b.send({ t: 'join', code, name: 'Ben' });
    await b.next('welcome');
    a.autoplay = false;
    b.autoplay = false;
    a.send({ t: 'start' });
    await a.next('match');
    const c = new Client({}, fastPort);
    await c.opened();
    c.send({ t: 'join', code, name: 'Cy' });
    const err = await c.next('error');
    expect(err.code).toBe('room-full');
    [a, b, c].forEach((p) => p.close());
  });

  it('only accepts a move from the player whose turn it is', async () => {
    const a = await openPlayer();
    const b = await openPlayer();
    b.autoplay = false;
    a.send({ t: 'create', name: 'Ana', settings: settings() });
    const { code } = await a.next('welcome');
    b.send({ t: 'join', code, name: 'Ben' });
    await b.next('welcome');
    a.autoplay = false;
    a.send({ t: 'start' });
    await Promise.all([a.next('match'), b.next('match')]);
    // Wait for the first prompt to land on one of them.
    const deadline = Date.now() + 5000;
    while (!a.viewer?.getState().prompt && !b.viewer?.getState().prompt) {
      if (Date.now() > deadline) throw new Error('No prompt');
      await new Promise((r) => setTimeout(r, 10));
    }
    const [toAct, waiting] = a.viewer!.getState().prompt ? [a, b] : [b, a];
    waiting.send({ t: 'act', action: { type: 'call' } });
    expect((await waiting.next('error')).code).toBe('move');
    toAct.send({ t: 'act', action: { type: 'raise', to: 999_999 } });
    expect((await toAct.next('error')).code).toBe('move');
    a.close();
    b.close();
  });
});

describe('the online dealer', () => {
  it('commits before it sees any seed, mixes in each seat\'s seed in seat order, and only once', () => {
    const announced: string[] = [];
    const dealer = new CommitAheadDealer((c) => announced.push(c));
    const first = dealer.commitment;
    expect(dealer.contribute(2, first, 'bb'.repeat(16))).toBe(true);
    expect(dealer.contribute(0, first, 'aa'.repeat(16))).toBe(true);
    expect(dealer.contribute(0, first, 'cc'.repeat(16))).toBe(false); // second try from the same seat
    expect(dealer.contribute(1, 'ee'.repeat(32), 'dd'.repeat(16))).toBe(false); // wrong fingerprint
    const deal = dealer.deal('online-1');
    expect(deal.fairness!.commitment).toBe(first);
    expect(deal.fairness!.clientSeeds).toEqual(['aa'.repeat(16), 'bb'.repeat(16)]);
    expect(announced).toEqual([dealer.commitment]);
    expect(dealer.commitment).not.toBe(first);
    // Late seeds for a hand already dealt don't count towards the next.
    expect(dealer.contribute(1, first, 'dd'.repeat(16))).toBe(false);
  });
});

describe('serving the game', () => {
  function get(p: string, method = 'GET'): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: p, method }, (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  it('serves the game with safety headers, and caches only fingerprinted files', async () => {
    const home = await get('/');
    expect(home.status).toBe(200);
    expect(home.body).toContain('<title>Poker</title>');
    expect(home.headers['content-security-policy']).toContain("default-src 'self'");
    expect(home.headers['x-content-type-options']).toBe('nosniff');
    expect(home.headers['cache-control']).toBe('no-cache');
    const asset = await get('/assets/app-abc123.js');
    expect(asset.headers['content-type']).toContain('javascript');
    expect(asset.headers['cache-control']).toContain('immutable');
    // A page address the game handles itself gets the game.
    expect((await get('/join/ABCDEF')).body).toContain('<title>Poker</title>');
    expect((await get('/nope.png')).status).toBe(404);
    expect((await get('/', 'POST')).status).toBe(405);
    expect((await get('/healthz')).body).toBe('ok');
  });

  it('never serves anything outside the game folder', async () => {
    for (const p of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/assets/../../secret.txt', '/..%5csecret.txt', '/%00', '/%E0%A4%A']) {
      const res = await get(p);
      expect(res.body, p).not.toContain('TOP SECRET');
    }
    expect(resolveInside(root, '/../secret.txt')).toBe(path.join(root, 'secret.txt'));
    expect(resolveInside(root, '/..%5csecret.txt')).toBeNull();
    expect(resolveInside(root, '/a%00b')).toBeNull();
  });
});

describe('behind a tunnel or a proxy', () => {
  const connect = (to: number, headers: Record<string, string>) => {
    const c = new Client(headers, to);
    return c.opened().then(() => c, () => null);
  };

  it('a Cloudflare Tunnel: the public address works, and visitors are told apart by the address Cloudflare gives', async () => {
    const tunnelled = createGameServer({ content: CONTENT.content, staticDir: root, pace: 0, trustProxy: 'cloudflare', limits: { perAddress: 1 } });
    const to = await tunnelled.listen(0, '127.0.0.1');
    const from = (ip: string, extra = {}) => ({ Host: 'poker.example.com', Origin: 'https://poker.example.com', 'CF-Connecting-IP': ip, ...extra });
    const first = await connect(to, from('203.0.113.1'));
    expect(first).not.toBeNull();
    // A made-up X-Forwarded-For doesn't make the same visitor look new.
    expect(await connect(to, from('203.0.113.1', { 'X-Forwarded-For': '198.51.100.9' }))).toBeNull();
    expect(await connect(to, from('203.0.113.2'))).not.toBeNull();
    // Another website still can't connect.
    expect(await connect(to, from('203.0.113.3', { Origin: 'https://evil.example' }))).toBeNull();
    await tunnelled.close();
  });

  it('your own proxy: only the address it added counts', async () => {
    const proxied = createGameServer({ content: CONTENT.content, staticDir: root, pace: 0, trustProxy: 'forwarded', limits: { perAddress: 1 } });
    const to = await proxied.listen(0, '127.0.0.1');
    expect(await connect(to, { 'X-Forwarded-For': '203.0.113.1' })).not.toBeNull();
    expect(await connect(to, { 'X-Forwarded-For': '198.51.100.9, 203.0.113.1' })).toBeNull();
    expect(await connect(to, { 'X-Forwarded-For': '203.0.113.1, 203.0.113.2' })).not.toBeNull();
    await proxied.close();
  });
});

describe('on a home network', () => {
  it('finds the address other devices can use', () => {
    const ip = (address: string, internal = false) => [{ address, internal, family: 'IPv4', netmask: '', mac: '', cidr: null }] as never;
    expect(homeAddresses({ lo: ip('127.0.0.1', true), docker0: ip('172.17.0.1'), eth0: ip('10.0.0.4'), wlan0: ip('192.168.1.23'), en5: ip('169.254.3.3') })).toEqual([
      '192.168.1.23',
      '10.0.0.4',
    ]);
  });

  it('tells its home address to the computer it runs on, and to nobody else', async () => {
    const home = createGameServer({ content: CONTENT.content, staticDir: root, pace: 0, homeAddresses: () => ['192.168.1.23'] });
    const to = await home.listen(0, '127.0.0.1');
    const ask = (host: string) =>
      new Promise<unknown>((resolve, reject) => {
        httpGet({ host: '127.0.0.1', port: to, path: '/network.json', headers: { Host: host } }, (res) => {
          let body = '';
          res.on('data', (d) => (body += d)).on('end', () => resolve(JSON.parse(body)));
        }).on('error', reject);
      });
    expect(await ask(`localhost:${to}`)).toEqual({ links: [`http://192.168.1.23:${to}`] });
    expect(await ask('poker.example.com')).toEqual({ links: [] }); // through a tunnel
    await home.close();
  });
});
