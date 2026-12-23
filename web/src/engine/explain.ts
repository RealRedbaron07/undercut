/** The numbers behind a forecast, in the words used in champ select: comfort, prio, "with Vi", "into Ryze", "need AP". */
import model from "../data/model.json";
import { type Forecaster, type LiveClue, liveWeights, type Moment, topOf } from "./forecast";
import type { Role } from "./log";

type Clues = Record<LiveClue, Float64Array>;

/** Clues about the draft on the board, as opposed to the player or the meta. */
const CONTEXT: LiveClue[] = ["synergy", "versus", "lane", "timing", "balance"];

/** How far each clue lifts a champion above the ones that are realistic right now, in units of the forecast. */
function lifts(m: Moment, champ: number, clues: Clues, p: Float64Array, keys: LiveClue[]) {
  const rivals = topOf(p, model.stars.rivals);
  const w = liveWeights(m.game, m.slot);
  return keys
    .map((k) => ({ k, v: w[k] * (clues[k][champ] - rivals.reduce((s, c) => s + clues[k][c], 0) / rivals.length) }))
    .sort((a, b) => b.v - a.v);
}

/** How much the draft on the board speaks for a champion. Port of fit_edge() in pipeline/forecast.py. */
export const fitEdge = (m: Moment, champ: number, clues: Clues, p: Float64Array): number =>
  lifts(m, champ, clues, p, CONTEXT).reduce((s, x) => s + x.v, 0);

function words(f: Forecaster, m: Moment, r: Role, champ: number, k: LiveClue): string | null {
  const name = (c: number) => f.book.log.champs[c].name;
  const most = (list: number[], fit: (c: number) => number) => list.reduce((a, b) => (fit(b) > fit(a) ? b : a));
  const into = () => (m.theirs.length ? `Into ${name(most(m.theirs, (c) => f.versus(champ, c)))}` : null);
  switch (k) {
    case "pool":
      return f.habit(m.us.pids[r], r).own[champ] > 0.06 ? "Comfort" : "Meta";
    case "hot":
      return "Hot";
    case "contested":
      return "High prio";
    case "rebanned":
      return "Was banned";
    case "targeted":
      return "Target banned";
    case "synergy":
      return m.ours.length ? `With ${name(most(m.ours, (c) => f.synergy(champ, c)))}` : null;
    case "versus":
    case "lane":
      return into();
    case "timing":
      return m.slot < 3 ? "Early pick" : m.slot < 6 ? null : "Late pick";
    case "balance":
      return Math.abs(f.damageLean(m.ours)) > 0.03 ? (f.phys[champ] < 0.5 ? "Need AP" : "Need AD") : null;
  }
}

function speak(
  f: Forecaster,
  m: Moment,
  r: Role,
  champ: number,
  list: { k: LiveClue; v: number }[],
  least: number,
  max: number,
) {
  const out: string[] = [];
  for (const { k, v } of list) {
    const text = v > least ? words(f, m, r, champ, k) : null;
    if (text && !out.includes(text)) out.push(text);
    if (out.length === max) break;
  }
  return out;
}

/** The clues that lift this champion most above the other realistic options, strongest first. */
export const tags = (f: Forecaster, m: Moment, r: Role, champ: number, clues: Clues, p: Float64Array): string[] =>
  speak(f, m, r, champ, lifts(m, champ, clues, p, Object.keys(clues) as LiveClue[]), 0.08, 2);

export interface Rating {
  /** 0 to 3: one if he plays it, one if it fits this draft, one more if it fits very well. */
  stars: number;
  fit: number;
  why: string[];
  /** He has never shown it on stage, and the card should say so. */
  fresh: boolean;
}

/**
 * Stars for one of our own picks. Two of the three are for fit, because fit is the only voice behind a pick that is
 * linked to winning (pipeline/beliefs.py, "fit"). The third asks whether this player can really bring it on stage.
 */
export function rate(f: Forecaster, m: Moment, r: Role, champ: number, clues: Clues, p: Float64Array): Rating {
  const pid = m.us.pids[r];
  const { own, played } = f.habit(pid, r);
  const feared = f.targeted(m.us.id, pid)[champ] > 0.2;
  const plays = feared || own[champ] > 0.05 || played[champ] >= 8;
  const list = lifts(m, champ, clues, p, CONTEXT);
  const fit = list.reduce((s, x) => s + x.v, 0);
  const level = fit > model.stars.fits_well ? 2 : fit > model.stars.fits ? 1 : 0;
  const why = plays ? [feared ? "Target banned" : "Comfort"] : [];
  if (level) {
    const said = speak(f, m, r, champ, list, 0.05, level);
    why.push(...(said.length ? said : ["Fits"]));
  }
  return { stars: Number(plays) + level, fit, why, fresh: played[champ] === 0 };
}
