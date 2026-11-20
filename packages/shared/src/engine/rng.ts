const MASK64 = (1n << 64n) - 1n;

const rotl = (x: bigint, k: bigint): bigint => ((x << k) | (x >> (64n - k))) & MASK64;

/** splitmix64: expands one 64-bit seed into the four words xoshiro needs. */
function splitmix64(state: { s: bigint }): bigint {
  state.s = (state.s + 0x9e3779b97f4a7c15n) & MASK64;
  let z = state.s;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  return (z ^ (z >> 31n)) & MASK64;
}

/**
 * xoshiro256** seeded from a single 64-bit value.
 *
 * Deterministic on purpose: the seed stored with a paper reproduces the exact
 * draw, which is what lets a disputed paper be re-derived. Not a CSPRNG; the
 * seed itself must come from crypto randomness (see `randomSeed`).
 */
export class Rng {
  private s: [bigint, bigint, bigint, bigint];

  constructor(seed: bigint) {
    const sm = { s: BigInt.asUintN(64, seed) };
    this.s = [splitmix64(sm), splitmix64(sm), splitmix64(sm), splitmix64(sm)];
  }

  nextU64(): bigint {
    const s = this.s;
    const result = (rotl((s[1] * 5n) & MASK64, 7n) * 9n) & MASK64;
    const t = (s[1] << 17n) & MASK64;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 45n);
    return result;
  }

  /**
   * Uniform integer in [0, n) with no modulo bias: values from the biased tail
   * of the 32-bit range are rejected rather than folded back.
   */
  below(n: number): number {
    if (!Number.isInteger(n) || n < 1 || n > 0x1_0000_0000) {
      throw new RangeError(`below(${n}): n must be an integer in [1, 2^32]`);
    }
    if (n === 1) return 0;
    const range = 0x1_0000_0000;
    const limit = range - (range % n);
    for (;;) {
      const x = Number(this.nextU64() >> 32n);
      if (x < limit) return x % n;
    }
  }

  /** Fisher-Yates. Returns a new array; the input is untouched. */
  shuffle<T>(items: readonly T[]): T[] {
    const a = items.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.below(i + 1);
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }

  /** k distinct items, uniformly, via a partial shuffle. */
  sample<T>(items: readonly T[], k: number): T[] {
    if (k > items.length) throw new RangeError(`sample: asked for ${k} of ${items.length}`);
    const a = items.slice();
    for (let i = 0; i < k; i++) {
      const j = i + this.below(a.length - i);
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a.slice(0, k);
  }
}

/** A fresh 64-bit seed from the platform CSPRNG. */
export function randomSeed(): bigint {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}
