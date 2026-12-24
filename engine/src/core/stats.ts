export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}
export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}
/** Linear-interpolated percentile, p in [0,100]. */
export function percentile(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const r = (p / 100) * (s.length - 1);
  const lo = Math.floor(r), hi = Math.ceil(r);
  return s[lo]! + (s[hi]! - s[lo]!) * (r - lo);
}
export const median = (xs: number[]) => percentile(xs, 50);

/** Wilson score interval for a binomial proportion (95% by default). */
export function wilson(successes: number, n: number, z = 1.96): { value: number; low: number; high: number; n: number } {
  if (n === 0) return { value: NaN, low: NaN, high: NaN, n: 0 };
  const p = successes / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { value: p, low: Math.max(0, (c - h) / d), high: Math.min(1, (c + h) / d), n };
}

export function normalCdf(x: number): number {
  // Abramowitz-Stegun 7.1.26 via erf
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/**
 * Two-proportion z-test. Returns one-sided p for "current < baseline" (degradation)
 * and two-sided p. Uses pooled variance.
 */
export function twoProportionTest(s1: number, n1: number, s2: number, n2: number) {
  if (n1 === 0 || n2 === 0) return { z: NaN, pLess: NaN, pTwoSided: NaN, diff: NaN };
  const p1 = s1 / n1, p2 = s2 / n2;
  const pool = (s1 + s2) / (n1 + n2);
  const se = Math.sqrt(pool * (1 - pool) * (1 / n1 + 1 / n2));
  if (se === 0) return { z: 0, pLess: p2 < p1 ? 0 : 1, pTwoSided: p1 === p2 ? 1 : 0, diff: p2 - p1 };
  const z = (p2 - p1) / se;
  return { z, pLess: normalCdf(z), pTwoSided: 2 * (1 - normalCdf(Math.abs(z))), diff: p2 - p1 };
}

/** Mann-Whitney U (normal approximation, tie-corrected). Returns two-sided p and rank-biserial effect. */
export function mannWhitney(a: number[], b: number[]) {
  const n1 = a.length, n2 = b.length;
  if (n1 < 3 || n2 < 3) return { p: NaN, effect: NaN };
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))].sort((x, y) => x.v - y.v);
  const ranks = new Array(all.length).fill(0);
  let tieTerm = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1]!.v === all[i]!.v) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = r;
    const t = j - i + 1;
    tieTerm += t ** 3 - t;
    i = j + 1;
  }
  let r1 = 0;
  all.forEach((x, i) => { if (x.g === 0) r1 += ranks[i]; });
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const mu = (n1 * n2) / 2;
  const N = n1 + n2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (N + 1 - tieTerm / (N * (N - 1))));
  if (sigma === 0) return { p: 1, effect: 0 };
  const z = (u1 - mu) / sigma;
  return { p: 2 * (1 - normalCdf(Math.abs(z))), effect: (2 * u1) / (n1 * n2) - 1 };
}

/** Jensen-Shannon divergence (base 2, in [0,1]) between two sparse distributions keyed by token. */
export function jsDivergence(p: Record<string, number>, q: Record<string, number>): number {
  const keys = new Set([...Object.keys(p), ...Object.keys(q)]);
  const norm = (d: Record<string, number>) => {
    const s = Object.values(d).reduce((a, b) => a + b, 0) || 1;
    return (k: string) => (d[k] ?? 0) / s;
  };
  const P = norm(p), Q = norm(q);
  let js = 0;
  for (const k of keys) {
    const a = P(k), b = Q(k), m = (a + b) / 2;
    if (a > 0) js += 0.5 * a * Math.log2(a / m);
    if (b > 0) js += 0.5 * b * Math.log2(b / m);
  }
  return Math.max(0, Math.min(1, js));
}

export function cosine(a: number[], b: number[]): number {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i]! * b[i]!; na += a[i]! ** 2; nb += b[i]! ** 2; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

/** Lexical fallback when no embedding model is configured. Clearly labelled by callers. */
export function tokenJaccard(a: string, b: string): number {
  const tk = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const A = tk(a), B = tk(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** EWMA series; returns the smoothed series. */
export function ewma(xs: number[], lambda = 0.3): number[] {
  const out: number[] = [];
  xs.forEach((x, i) => out.push(i === 0 ? x : lambda * x + (1 - lambda) * out[i - 1]!));
  return out;
}

/**
 * One-sided lower CUSUM for detecting a downward mean shift.
 * k = allowance (in sigma units), h = decision threshold (sigma units).
 */
export function cusumLower(xs: number[], target: number, sigma: number, k = 0.5, h = 4) {
  const s: number[] = [];
  let c = 0, alarmAt: number | null = null;
  const sd = sigma > 0 ? sigma : 1e-9;
  xs.forEach((x, i) => {
    c = Math.max(0, c + (target - x) / sd - k);
    s.push(c);
    if (alarmAt === null && c > h) alarmAt = i;
  });
  return { series: s, alarmAt, current: s.at(-1) ?? 0 };
}

export function movingAverage(xs: number[], w = 3): number[] {
  return xs.map((_, i) => mean(xs.slice(Math.max(0, i - w + 1), i + 1)));
}
