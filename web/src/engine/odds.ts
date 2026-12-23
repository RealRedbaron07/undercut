/** Win odds: team strength, side and series score, moved only by the draft signals that survived testing (fit and recent form). */
import data from "../data/beliefs.json";
import model from "../data/model.json";
import type { Forecaster } from "./forecast";

const w = data.win;
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export interface Odds {
  /** Before a single champion is picked. */
  base: number;
  now: number;
  /** Win-rate points the draft has moved so far, split by cause. */
  synergy: number;
  form: number;
}

/** Average pair fit of a draft, 0 when there are fewer than two picks. */
export function fit(f: Forecaster, picks: number[]): number {
  let s = 0,
    k = 0;
  for (let i = 0; i < picks.length; i++)
    for (let j = i + 1; j < picks.length; j++) {
      s += f.synergy(picks[i], picks[j]);
      k++;
    }
  return k ? s / k : 0;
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
  // Scale by how much of each draft exists, so two picks cannot swing the odds like ten.
  const weight = (p: number[]) => (p.length * (p.length - 1)) / 20;
  const synergy = w.synergy * (fit(f, ours) * weight(ours) - fit(f, theirs) * weight(theirs));
  const sum = (p: number[]) => p.reduce((s, c) => s + f.form[c], 0);
  const form = w.form * (sum(ours) - sum(theirs));
  const p0 = sigmoid(base),
    p1 = sigmoid(base + synergy + form);
  const total = synergy + form;
  const part = (x: number) => (total === 0 ? 0 : (100 * (p1 - p0) * x) / total);
  return { base: p0, now: p1, synergy: part(synergy), form: part(form) };
}
