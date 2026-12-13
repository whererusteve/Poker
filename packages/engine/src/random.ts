import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

/**
 * Anything that can produce uniformly random 32-bit unsigned integers.
 *
 * The shuffle only ever asks for randomness through this interface, so the
 * same shuffle code runs on the live cryptographic source and on the
 * seed-driven stream used for "verify this hand".
 */
export interface RandomSource {
  nextUint32(): number;
}

const TWO_32 = 0x1_0000_0000;

/**
 * The operating system's cryptographic random generator: crypto.getRandomValues,
 * which is built into every modern browser and into Node.
 *
 * Plain-English: this is the same kind of randomness used to make encryption
 * keys. Nobody can predict the next value, even after watching millions of
 * earlier ones.
 */
export class CryptoRandomSource implements RandomSource {
  private readonly buffer = new Uint32Array(256);
  private index = this.buffer.length;

  constructor() {
    if (typeof globalThis.crypto?.getRandomValues !== 'function') {
      throw new Error('No cryptographic random source is available in this environment.');
    }
  }

  nextUint32(): number {
    if (this.index >= this.buffer.length) {
      globalThis.crypto.getRandomValues(this.buffer);
      this.index = 0;
    }
    return this.buffer[this.index++]!;
  }
}

/**
 * A uniform integer in [0, maxExclusive), with no modulo bias.
 *
 * Taking `random % n` directly would favour small results whenever 2^32 is not
 * an exact multiple of n. Instead we throw away the few values at the very top
 * of the range that would cause that lean ("rejection sampling"). For a
 * 52-card deck that's about 1 value in 100 million, so it costs nothing.
 */
export function randomInt(source: RandomSource, maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > TWO_32) {
    throw new RangeError(`maxExclusive must be an integer in 1..2^32, got ${maxExclusive}`);
  }
  const limit = TWO_32 - (TWO_32 % maxExclusive); // largest multiple of maxExclusive ≤ 2^32
  for (;;) {
    const x = source.nextUint32();
    if (x < limit) return x % maxExclusive;
  }
}

/**
 * A deterministic stream of random-looking numbers made from a secret key and a
 * message, using HMAC-SHA256 in counter mode:
 *
 *   block i = HMAC-SHA256(key, message || i)
 *
 * The same key and message always give the same stream, which is what lets
 * anyone re-create a hand's shuffle after the server reveals its seed. Without
 * the key, the stream can't be predicted.
 */
export class HmacStream implements RandomSource {
  private block: Uint32Array = new Uint32Array(0);
  private index = 0;
  private counter = 0;

  constructor(
    private readonly key: Uint8Array,
    private readonly message: Uint8Array,
  ) {
    if (key.length < 16) throw new RangeError('HmacStream key must be at least 16 bytes');
  }

  nextUint32(): number {
    if (this.index >= this.block.length) this.refill();
    return this.block[this.index++]!;
  }

  private refill(): void {
    const input = new Uint8Array(this.message.length + 4);
    input.set(this.message, 0);
    new DataView(input.buffer).setUint32(this.message.length, this.counter++, false);
    const mac = hmac(sha256, this.key, input);
    const view = new DataView(mac.buffer, mac.byteOffset, mac.byteLength);
    const words = new Uint32Array(mac.length / 4);
    for (let i = 0; i < words.length; i++) words[i] = view.getUint32(i * 4, false);
    this.block = words;
    this.index = 0;
  }
}
