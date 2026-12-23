/** Where junglers and supports stand in the first 14 minutes. Mirrors pipeline/paths.py. */
import type { Role } from "./log";

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
const value = new Map([...DIGITS].map((d, i) => [d, i]));
export const GRID = 64;
export const START = 90;
export const STEP = 12;
export const END = 840;

/** game id: [times, blue jungle, red jungle, blue support, red support] */
export type Paths = Record<string, [string, string, string, string, string]>;

export interface Stop {
  /** Seconds on the game clock. */
  t: number;
  col: number;
  /** 0 is the bottom of the map. */
  row: number;
}

export type Mover = Extract<Role, 1 | 4>;

export function stops(paths: Paths, game: string, blue: boolean, role: Mover): Stop[] {
  const g = paths[game];
  if (!g) return [];
  const seat = g[(role === 1 ? 1 : 3) + (blue ? 0 : 1)];
  if (!seat) return [];
  return [...g[0]].map((c, i) => ({
    t: START + STEP * value.get(c)!,
    col: value.get(seat[2 * i])!,
    row: value.get(seat[2 * i + 1])!,
  }));
}

/** A smooth picture of where those stops are: GRID x GRID, sums to 1, row 0 at the top so it can be drawn as is. */
export function heat(list: Stop[], from: number, to: number, spread = 1.7): Float64Array {
  const count = new Float64Array(GRID * GRID);
  let n = 0;
  for (const s of list) {
    if (s.t < from || s.t >= to) continue;
    count[(GRID - 1 - s.row) * GRID + s.col]++;
    n++;
  }
  if (!n) return count;
  const reach = Math.ceil(spread * 3);
  const bell = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * spread * spread)));
  const total = bell.reduce((a, b) => a + b, 0);
  const pass = (from: Float64Array, stride: number, other: number) => {
    const out = new Float64Array(from.length);
    for (let line = 0; line < GRID; line++)
      for (let i = 0; i < GRID; i++) {
        let v = 0;
        for (let k = -reach; k <= reach; k++) {
          const j = i + k;
          if (j >= 0 && j < GRID) v += from[line * other + j * stride] * bell[k + reach];
        }
        out[line * other + i * stride] = v / total;
      }
    return out;
  };
  return pass(pass(count, 1, GRID), GRID, 1).map((v) => v / n);
}
