import type { Action } from '@poker/engine';
import { SPEEDS, type Speed } from './content';
import type { Contestant } from './display';
import type { TableMsg } from './messages';

/**
 * What travels between a player's browser and the game server.
 *
 * The server trusts nothing that arrives: every message from a browser goes
 * through `parseClientMessage`, which accepts only the exact shapes below and
 * turns anything else into null.
 */

/**
 * Table codes avoid look-alike characters (no 0/O, 1/I) and vowels, so a
 * random code can't spell a word, rude or otherwise. 29^6 is about 600
 * million codes.
 */
export const ROOM_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const MAX_SEATS = 9;
export const NAME_MAX = 16;
export const SHOT_CLOCKS = [15, 30, 60] as const;
export type ShotClock = (typeof SHOT_CLOCKS)[number];
export const STARTING_STACKS = [1000, 1500, 3000] as const;

export interface RoomSettings {
  speed: Speed;
  /** Seconds each player gets to act before the dealer checks or folds for them. */
  shotClock: ShotClock;
  /** Bots filling empty seats. */
  bots: number;
  startingStack: (typeof STARTING_STACKS)[number];
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = { speed: 'normal', shotClock: 30, bots: 0, startingStack: 1500 };

export type ClientMsg =
  | { t: 'create'; name: string; settings: RoomSettings }
  | { t: 'join'; code: string; name: string }
  | { t: 'resume'; code: string; token: string }
  | { t: 'settings'; settings: RoomSettings }
  | { t: 'start' }
  | { t: 'act'; action: Action }
  /** This device's random contribution to the next hand's shuffle, sent after seeing that hand's fingerprint. */
  | { t: 'seed'; seed: string; for: string }
  | { t: 'leave' }
  | { t: 'ping' };

export interface LobbyPlayer {
  id: string;
  name: string;
  host: boolean;
  connected: boolean;
  you: boolean;
}

export interface LobbyState {
  code: string;
  status: 'lobby' | 'playing';
  players: LobbyPlayer[];
  settings: RoomSettings;
}

export type ErrorCode =
  | 'no-room'
  | 'room-full'
  | 'in-progress'
  | 'bad-token'
  /** This seat was opened in another tab or on another device. */
  | 'replaced'
  | 'bad-message'
  | 'not-host'
  | 'not-ready'
  | 'rate'
  | 'server-full'
  | 'move';

export type ServerMsg =
  /** You're in. Keep the token: it gets you back in after a dropped connection. */
  | { t: 'welcome'; code: string; token: string; playerId: string }
  | { t: 'lobby'; lobby: LobbyState }
  /** The fingerprint of the next hand's secret seed. Answer with a `seed` message. */
  | { t: 'commit'; commitment: string }
  /** Your seed for this fingerprint was taken and will go into that hand's shuffle. */
  | { t: 'seed-ok'; for: string }
  /** A match is starting (or you rejoined one). `seat` is yours. */
  | { t: 'match'; contestants: Contestant[]; startingStack: number; speed: Speed; shotClock: number; seat: number }
  | { t: 'table'; m: TableMsg }
  /** Everything you missed while you were away, to catch your screen up. */
  | { t: 'replay'; msgs: TableMsg[] }
  | { t: 'presence'; seat: number; away: boolean }
  | { t: 'error'; message: string; code: ErrorCode }
  | { t: 'pong' };

// --- Checking what arrives -----------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);
const MAX_CHIPS = 1_000_000_000;

/**
 * A display name, made safe: no control or invisible characters, no
 * right-to-left tricks, spaces tidied, at most 16 characters. Null if nothing
 * printable is left.
 */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const tidy = raw
    .normalize('NFKC')
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(tidy).slice(0, NAME_MAX).join('').trim();
  return chars.length > 0 ? chars : null;
}

export function cleanCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

function parseSettings(v: unknown): RoomSettings | null {
  if (!isObj(v)) return null;
  const { speed, shotClock, bots, startingStack } = v;
  if (typeof speed !== 'string' || !SPEEDS.includes(speed as Speed)) return null;
  if (!SHOT_CLOCKS.includes(shotClock as ShotClock)) return null;
  if (typeof bots !== 'number' || !Number.isInteger(bots) || bots < 0 || bots > MAX_SEATS - 1) return null;
  if (!STARTING_STACKS.includes(startingStack as RoomSettings['startingStack'])) return null;
  return { speed: speed as Speed, shotClock: shotClock as ShotClock, bots, startingStack: startingStack as RoomSettings['startingStack'] };
}

function parseAction(v: unknown): Action | null {
  if (!isObj(v)) return null;
  switch (v.type) {
    case 'fold':
    case 'check':
    case 'call':
    case 'allIn':
      return { type: v.type };
    case 'bet':
    case 'raise': {
      const to = v.to;
      if (typeof to !== 'number' || !Number.isInteger(to) || to <= 0 || to > MAX_CHIPS) return null;
      return { type: v.type, to };
    }
    default:
      return null;
  }
}

/** Turn raw text from a browser into a message, or null if it isn't exactly one we accept. */
export function parseClientMessage(raw: string): ClientMsg | null {
  if (raw.length > 4096) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  switch (v.t) {
    case 'create': {
      const name = cleanName(v.name);
      const settings = parseSettings(v.settings);
      return name && settings ? { t: 'create', name, settings } : null;
    }
    case 'join': {
      const name = cleanName(v.name);
      const code = cleanCode(v.code);
      return name && code ? { t: 'join', code, name } : null;
    }
    case 'resume': {
      const code = cleanCode(v.code);
      return code && typeof v.token === 'string' && HEX32.test(v.token) ? { t: 'resume', code, token: v.token } : null;
    }
    case 'settings': {
      const settings = parseSettings(v.settings);
      return settings ? { t: 'settings', settings } : null;
    }
    case 'act': {
      const action = parseAction(v.action);
      return action ? { t: 'act', action } : null;
    }
    case 'seed':
      return typeof v.seed === 'string' && HEX32.test(v.seed) && typeof v.for === 'string' && HEX64.test(v.for)
        ? { t: 'seed', seed: v.seed, for: v.for }
        : null;
    case 'start':
    case 'leave':
    case 'ping':
      return { t: v.t };
    default:
      return null;
  }
}
