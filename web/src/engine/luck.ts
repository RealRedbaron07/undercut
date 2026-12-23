/**
 * Could it just be luck? A scouting report that looks at 100 things about a team will always find a few that seem
 * odd. Every habit gets a luck score here, and `standOut` then raises the bar by how many things were looked at.
 */

const logFactorial: number[] = [0];
function lnF(n: number): number {
  for (let i = logFactorial.length; i <= n; i++) logFactorial.push(logFactorial[i - 1] + Math.log(i));
  return logFactorial[n];
}
const chance = (k: number, n: number, p: number) =>
  Math.exp(lnF(n) - lnF(k) - lnF(n - k) + k * Math.log(p) + (n - k) * Math.log(1 - p));

/** k out of n when the usual rate is p: how often would luck alone land at least this far out, on either side? */
export function luckOfCount(k: number, n: number, p: number): number {
  if (!n) return 1;
  const q = Math.min(1 - 1e-9, Math.max(1e-9, p));
  let over = 0,
    under = 0;
  for (let i = 0; i <= n; i++) {
    const v = chance(i, n, q);
    if (i >= k) over += v;
    if (i <= k) under += v;
  }
  return Math.min(1, 2 * Math.min(over, under));
}

/** An average against a baseline, allowing for how much the values jump around (Student's t, two-sided). */
export function luckOfAverage(values: number[], base: number): number {
  const n = values.length;
  if (n < 3) return 1;
  const m = values.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  if (sd < 1e-12) return m === base ? 1 : 0;
  const t = Math.abs(m - base) / (sd / Math.sqrt(n)),
    df = n - 1;
  // Wallace's approximation to Student's t: within a few percent of the exact answer from five values up.
  return 2 * upperTail(((8 * df + 1) / (8 * df + 3)) * Math.sqrt(df * Math.log(1 + (t * t) / df)));
}

function upperTail(z: number): number {
  const t = 1 / (1 + 0.2316419 * z);
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return Math.min(0.5, (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * poly);
}

/** Every share of a series of up to five games is a whole number of sixtieths, so sums can be exact. */
const PARTS = 60;

/**
 * Draw as many series as the team played from everybody else's series, at random: how often is the average share at
 * least as high? Works on whole series because a team that bans a champion in Game 1 tends to repeat it in Game 2,
 * which counts as one decision, not two.
 */
export function luckOfSeries(mine: number[], league: number[]): number {
  if (!mine.length || !league.length) return 1;
  const parts = new Map<number, number>();
  for (const v of league) {
    const k = Math.round(v * PARTS);
    parts.set(k, (parts.get(k) ?? 0) + 1 / league.length);
  }
  const want = mine.reduce((s, v) => s + Math.round(v * PARTS), 0);
  let dist = new Float64Array([1]);
  for (let i = 0; i < mine.length; i++) {
    const next = new Float64Array(dist.length + PARTS);
    for (const [k, w] of parts) for (let j = 0; j < dist.length; j++) next[j + k] += w * dist[j];
    dist = next;
  }
  let over = 0;
  for (let j = want; j < dist.length; j++) over += dist[j];
  return Math.min(1, over);
}

/** Benjamini-Hochberg: which of these stand out, if at most about `wrong` of the ones we list may be flukes. */
export function standOut(luck: number[], wrong = 0.1): boolean[] {
  const order = luck.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  let last = -1;
  order.forEach(({ p }, k) => {
    if (p <= (wrong * (k + 1)) / luck.length) last = k;
  });
  const out = luck.map(() => false);
  order.slice(0, last + 1).forEach(({ i }) => (out[i] = true));
  return out;
}
