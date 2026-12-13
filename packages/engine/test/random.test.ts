import { describe, expect, it } from 'vitest';
import { CryptoRandomSource, HmacStream, randomInt, type RandomSource } from '../src/index';

function scripted(values: number[]): RandomSource {
  let i = 0;
  return {
    nextUint32() {
      const v = values[i++];
      if (v === undefined) throw new Error('scripted source ran out');
      return v;
    },
  };
}

describe('randomInt', () => {
  it('rejects ranges it cannot serve', () => {
    const src = scripted([1]);
    expect(() => randomInt(src, 0)).toThrow(RangeError);
    expect(() => randomInt(src, 2.5)).toThrow(RangeError);
    expect(() => randomInt(src, 2 ** 32 + 1)).toThrow(RangeError);
  });

  it('throws away values that would cause modulo bias', () => {
    // 2^32 mod 3 = 1, so the single top value 0xFFFFFFFF must be rejected.
    const src = scripted([0xffffffff, 5]);
    expect(randomInt(src, 3)).toBe(2); // 5 % 3
  });

  it('keeps values below the rejection limit', () => {
    // 2^32 mod 52 = 48, so the limit is 2^32 - 48. The value just below it is accepted.
    const justBelow = 2 ** 32 - 48 - 1;
    expect(randomInt(scripted([justBelow]), 52)).toBe(justBelow % 52);
    expect(randomInt(scripted([2 ** 32 - 48, 7]), 52)).toBe(7);
  });

  it('serves a range of 1 without consuming bias', () => {
    expect(randomInt(scripted([123]), 1)).toBe(0);
  });
});

describe('HmacStream', () => {
  const key = new Uint8Array(32).fill(1);
  const msg = (s: string) => new TextEncoder().encode(s);

  it('is repeatable for the same key and message', () => {
    const a = new HmacStream(key, msg('hand-1'));
    const b = new HmacStream(key, msg('hand-1'));
    const xs = Array.from({ length: 50 }, () => a.nextUint32());
    const ys = Array.from({ length: 50 }, () => b.nextUint32());
    expect(xs).toEqual(ys);
  });

  it('changes completely when the message changes', () => {
    const a = new HmacStream(key, msg('hand-1'));
    const b = new HmacStream(key, msg('hand-2'));
    const xs = Array.from({ length: 16 }, () => a.nextUint32());
    const ys = Array.from({ length: 16 }, () => b.nextUint32());
    expect(xs.filter((x, i) => x === ys[i])).toHaveLength(0);
  });

  it('refuses short keys', () => {
    expect(() => new HmacStream(new Uint8Array(8), msg('x'))).toThrow(RangeError);
  });
});

describe('CryptoRandomSource', () => {
  it('produces 32-bit values that are not stuck', () => {
    const src = new CryptoRandomSource();
    const xs = Array.from({ length: 1000 }, () => src.nextUint32());
    expect(xs.every((x) => Number.isInteger(x) && x >= 0 && x < 2 ** 32)).toBe(true);
    expect(new Set(xs).size).toBeGreaterThan(990);
  });
});
