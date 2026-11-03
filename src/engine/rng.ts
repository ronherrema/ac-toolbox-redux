// Seeded random numbers (sfc32, seeded through splitmix32).
// Math.random is never used by the engine, so a make can always be replayed.

export class Rng {
  private a = 0; private b = 0; private c = 0; private d = 0;
  readonly seed: number;

  constructor(seed: number = Rng.freshSeed()) {
    this.seed = seed >>> 0;
    let s = this.seed;
    const split = () => {
      s = (s + 0x9e3779b9) >>> 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.a = split(); this.b = split(); this.c = split(); this.d = split();
    for (let i = 0; i < 12; i++) this.u32();
  }

  /** A new seed for a fresh make. The only place outside randomness is drawn. */
  static freshSeed(): number {
    const g = globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } };
    if (g.crypto?.getRandomValues) return g.crypto.getRandomValues(new Uint32Array(1))[0];
    return (Date.now() * 2654435761) >>> 0;
  }

  u32(): number {
    const t = (((this.a + this.b) >>> 0) + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = ((this.c << 21) | (this.c >>> 11)) >>> 0;
    this.c = (this.c + t) >>> 0;
    return t;
  }

  /** Uniform float in [0, 1). */
  float(): number {
    return this.u32() / 4294967296;
  }

  /** Uniform integer in [lo, hi], either order. */
  intIn(lo: number, hi: number): number {
    if (lo > hi) [lo, hi] = [hi, lo];
    return lo + Math.floor(this.float() * (hi - lo + 1));
  }

  /** Uniform float in [lo, hi), either order. */
  uniform(lo: number, hi: number): number {
    return lo + this.float() * (hi - lo);
  }

  /** Index in [0, n). */
  index(n: number): number {
    return Math.floor(this.float() * n);
  }

  getState(): [number, number, number, number] {
    return [this.a, this.b, this.c, this.d];
  }

  setState(s: [number, number, number, number]) {
    [this.a, this.b, this.c, this.d] = s;
  }
}
