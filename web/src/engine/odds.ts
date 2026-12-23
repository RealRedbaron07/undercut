/** Win odds: team strength, side and series score, moved only by the one draft signal that survived testing: champion strength. */
import data from "../data/beliefs.json";
import model from "../data/model.json";
import type { Forecaster } from "./forecast";

const w = data.win;
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export interface Odds {
  /** Before a single champion is picked. */
  base: number;
  /** With the champions picked so far. */
  now: number;
}

/** Where the series stands, seen from us. */
export interface Score {
  bestOf: number;
  us: number;
  them: number;
}

/** In best-of-fives the team in front keeps winning more than the ratings explain; in best-of-threes it does not. */
const leadOf = (s: Score) => (s.bestOf === 5 ? s.us - s.them : 0);

/** How likely each game from the next one to the last is to be played at all. Port of chance_played() in pipeline/forecast.py. */
export function chancePlayed(f: Forecaster, usId: string, themId: string, s: Score): number[] {
  const need = Math.floor(s.bestOf / 2) + 1,
    gap = (f.book.rating(usId) - f.book.rating(themId)) / 100;
  const out: number[] = [];
  let states = new Map<string, [number, number, number]>([["", [s.us, s.them, 1]]]);
  for (let game = s.us + s.them + 1; game <= s.bestOf; game++) {
    const live = [...states.values()].filter(([x, y]) => Math.max(x, y) < need);
    out.push(live.reduce((t, [, , v]) => t + v, 0));
    states = new Map();
    for (const [x, y, v] of live) {
      const p = sigmoid(model.score.elo * gap + model.score.lead * leadOf({ ...s, us: x, them: y }));
      for (const [a, b, q] of [
        [x + 1, y, v * p],
        [x, y + 1, v * (1 - p)],
      ] as const) {
        const k = `${a}-${b}`;
        states.set(k, [a, b, (states.get(k)?.[2] ?? 0) + q]);
      }
    }
  }
  return out;
}

export function odds(
  f: Forecaster,
  usId: string,
  themId: string,
  weBlue: boolean,
  score: Score,
  ours: number[],
  theirs: number[],
): Odds {
  const base =
    (w.elo * (f.book.rating(usId) - f.book.rating(themId))) / 100 +
    (weBlue ? w.blue : -w.blue) +
    w.lead * leadOf(score);
  const sum = (p: number[]) => p.reduce((s, c) => s + f.strength[c], 0);
  return { base: sigmoid(base), now: sigmoid(base + w.strength * (sum(ours) - sum(theirs))) };
}
