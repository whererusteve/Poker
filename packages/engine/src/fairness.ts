import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { Card } from './cards';
import { HmacStream } from './random';
import { shuffledDeck } from './shuffle';

/**
 * Provably fair dealing: commit, then reveal.
 *
 * 1. Before the hand, the dealer picks a secret 32-byte server seed and
 *    publishes only its SHA-256 fingerprint (the commitment).
 * 2. Each player's device adds its own random client seed. The dealer is
 *    already locked in, so it can't pick a seed that suits these.
 * 3. The deck is shuffled from server seed + client seeds + hand id.
 * 4. Afterwards the dealer reveals the server seed. Anyone can check that it
 *    matches the commitment and re-create the exact deck.
 */

export const FAIRNESS_SCHEME = 'poker-shuffle-v1';

const HEX_RE = /^[0-9a-f]+$/;
const HAND_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export interface DealInputs {
  /** 64 lowercase hex characters (32 bytes), secret until the reveal. */
  serverSeed: string;
  /** Lowercase hex strings, one per contributing player, in seat order. */
  clientSeeds: readonly string[];
  /** Unique id of the hand, e.g. "table7-42". */
  handId: string;
}

export interface FairnessRecord extends DealInputs {
  scheme: typeof FAIRNESS_SCHEME;
  /** SHA-256 of the server seed bytes, published before the hand. */
  commitment: string;
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/** A fresh 256-bit server seed. */
export function newServerSeed(): string {
  return randomHex(32);
}

/** A fresh 128-bit client seed. */
export function newClientSeed(): string {
  return randomHex(16);
}

/** The fingerprint published before the hand. */
export function commitTo(serverSeed: string): string {
  assertHex(serverSeed, 'serverSeed', 64);
  return bytesToHex(sha256(hexToBytes(serverSeed)));
}

function assertHex(value: string, name: string, exactLength?: number): void {
  if (typeof value !== 'string' || !HEX_RE.test(value) || value.length % 2 !== 0) {
    throw new TypeError(`${name} must be lowercase hex with an even number of characters`);
  }
  if (exactLength !== undefined && value.length !== exactLength) {
    throw new TypeError(`${name} must be ${exactLength} hex characters`);
  }
}

function validate(inputs: DealInputs): void {
  assertHex(inputs.serverSeed, 'serverSeed', 64);
  if (!HAND_ID_RE.test(inputs.handId)) throw new TypeError('handId has unexpected characters');
  if (inputs.clientSeeds.length > 16) throw new TypeError('At most 16 client seeds');
  inputs.clientSeeds.forEach((s, i) => {
    assertHex(s, `clientSeeds[${i}]`);
    if (s.length > 128) throw new TypeError(`clientSeeds[${i}] is too long`);
  });
}

/** The exact message mixed with the server seed. Changing this format changes every deck. */
export function dealMessage(inputs: Pick<DealInputs, 'clientSeeds' | 'handId'>): string {
  return `${FAIRNESS_SCHEME}|${inputs.handId}|${inputs.clientSeeds.join(',')}`;
}

/** Re-create the deck for a hand from its seeds. Same inputs, same deck, every time. */
export function deckFromSeeds(inputs: DealInputs): Card[] {
  validate(inputs);
  const stream = new HmacStream(hexToBytes(inputs.serverSeed), utf8ToBytes(dealMessage(inputs)));
  return shuffledDeck(stream);
}

/** Start a provably fair deal: pick the server seed, commit to it, shuffle. */
export function provablyFairDeal(handId: string, clientSeeds: readonly string[]): {
  record: FairnessRecord;
  deck: Card[];
} {
  const serverSeed = newServerSeed();
  const record: FairnessRecord = {
    scheme: FAIRNESS_SCHEME,
    serverSeed,
    clientSeeds: [...clientSeeds],
    handId,
    commitment: commitTo(serverSeed),
  };
  return { record, deck: deckFromSeeds(record) };
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: 'bad-input' | 'commitment-mismatch' | 'deck-mismatch'; detail: string };

/**
 * What "Verify this hand" runs. Checks the revealed seed against the
 * commitment, then (if a dealt deck or dealt cards are given) that they match.
 *
 * `dealt` can be the full deck or just the cards in the order they came off
 * the top (hole cards, burns and board), as a hand history records them.
 */
export function verifyDeal(
  record: Omit<FairnessRecord, 'scheme'> & { scheme?: string },
  dealt?: readonly Card[],
): VerifyResult {
  if (record.scheme !== undefined && record.scheme !== FAIRNESS_SCHEME) {
    return { ok: false, reason: 'bad-input', detail: `Unknown scheme ${record.scheme}` };
  }
  let expectedCommitment: string;
  let deck: Card[];
  try {
    expectedCommitment = commitTo(record.serverSeed);
    deck = deckFromSeeds(record);
  } catch (err) {
    return { ok: false, reason: 'bad-input', detail: (err as Error).message };
  }
  if (expectedCommitment !== record.commitment) {
    return {
      ok: false,
      reason: 'commitment-mismatch',
      detail: 'The revealed server seed does not match the commitment published before the hand.',
    };
  }
  if (dealt) {
    for (let i = 0; i < dealt.length; i++) {
      if (dealt[i] !== deck[i]) {
        return {
          ok: false,
          reason: 'deck-mismatch',
          detail: `Card ${i + 1} off the deck does not match the seeds.`,
        };
      }
    }
  }
  return { ok: true };
}
