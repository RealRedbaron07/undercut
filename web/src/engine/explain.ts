/** The numbers behind a forecast, in the words used in champ select: comfort, prio, "with Vi", "into Ryze", "need AP". */
import model from "../data/model.json";
import { type Forecaster, type LiveClue, liveWeights, type Moment, topOf } from "./forecast";
import type { Role } from "./log";

type Clues = Record<LiveClue, Float64Array>;

/** Clues about the draft on the board, as opposed to the player or the meta. */
const CONTEXT = model.context as LiveClue[];
/** Beyond this, the best teams in the world are clearly winning with it. */
const WINS_ABROAD = 0.03;

/** How far a champion stands out on some measure, against the ones that are realistic right now. Port of edge(). */
export function edge(v: ArrayLike<number>, p: Float64Array, champ: number): number {
  const rivals = topOf(p, model.stars.rivals);
  return v[champ] - rivals.reduce((s, c) => s + v[c], 0) / rivals.length;
}

/** How far each clue lifts a champion above the ones that are realistic right now, in units of the forecast. */
function lifts(m: Moment, champ: number, clues: Clues, p: Float64Array, keys: LiveClue[]) {
  const w = liveWeights(m.game, m.slot);
  return keys.map((k) => ({ k, v: w[k] * edge(clues[k], p, champ) })).sort((a, b) => b.v - a.v);
}

/** How much the draft on the board speaks for a champion. */
export const fitEdge = (m: Moment, champ: number, clues: Clues, p: Float64Array): number =>
  lifts(m, champ, clues, p, CONTEXT).reduce((s, x) => s + x.v, 0);

function words(f: Forecaster, m: Moment, r: Role, champ: number, k: LiveClue): string | null {
  const name = (c: number) => f.book.log.champs[c].name;
  /** The champion on the board that pulls hardest, over the roles it may play. */
  const most = (
    picks: number[],
    team: Moment["us"],
    pull: (c: number, q: number) => Float64Array,
    counts: (q: number) => boolean,
  ) => {
    const roles = f.roles(picks, team);
    const pulls = picks.map((c, i) =>
      roles[i].reduce((s, v, q) => (counts(q) && v > 0.02 ? s + v * pull(c, q)[champ] : s), 0),
    );
    return pulls.length ? name(picks[pulls.indexOf(Math.max(...pulls))]) : null;
  };
  switch (k) {
    case "pool":
      return f.habit(m.us.pids[r], r).own[champ] > 0.06 ? "Comfort" : "Meta";
    case "hot":
      return "Hot";
    case "contested":
      return "High prio";
    case "rebanned":
      return "Was banned";
    case "winning":
      return "Winning on it";
    case "abroad":
      return "Wins in LCK and LPL";
    case "wanted":
      return "Deny";
    case "targeted":
      return "Target banned";
    case "synergy":
    case "partner": {
      const lane = (q: number) => r + q === 7;
      const ally = most(
        m.ours,
        m.us,
        (c, q) => f.draftedWith(r, c, q),
        k === "partner" ? lane : (q) => q !== r && !lane(q),
      );
      return ally && `With ${ally}`;
    }
    case "versus":
    case "lane": {
      const enemy = most(
        m.theirs,
        m.them,
        (c, q) => f.draftedInto(r, c, q),
        (q) => (q === r) === (k === "lane"),
      );
      return enemy && `Into ${enemy}`;
    }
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

/**
 * The clues that lift this champion most above the other realistic options, strongest first. With `board`, what it does
 * to the draft in front of us comes before what the player and the meta say.
 */
export function tags(
  f: Forecaster,
  m: Moment,
  r: Role,
  champ: number,
  clues: Clues,
  p: Float64Array,
  board = false,
): string[] {
  const list = lifts(m, champ, clues, p, Object.keys(clues) as LiveClue[]);
  const onBoard = (x: { k: LiveClue }) => Number(CONTEXT.includes(x.k));
  if (board) list.sort((a, b) => onBoard(b) - onBoard(a) || b.v - a.v);
  return speak(f, m, r, champ, list, 0.08, 2);
}

export interface Rating {
  /** He plays it, it fits this draft, it has been winning: one star each. */
  stars: number;
  fit: number;
  /** How much more it wins than the other realistic picks, per game and beyond the strength of the teams playing it. */
  strong: number;
  why: string[];
  /** He has never shown it on stage, and the card should say so. */
  fresh: boolean;
}

/**
 * Stars for one of our own picks. Fit and strength are the two voices behind a pick that are linked to winning
 * (pipeline/beliefs.py, "fit" and "strength"); the third star asks whether this player can really bring it on stage.
 */
export function rate(f: Forecaster, m: Moment, r: Role, champ: number, clues: Clues, p: Float64Array): Rating {
  const pid = m.us.pids[r];
  const { own, played, scrims } = f.habit(pid, r);
  const feared = f.targeted(m.us.id, pid)[champ] > 0.2;
  const plays = feared || own[champ] > 0.05 || played[champ] >= 8 || scrims[champ] > 0;
  const list = lifts(m, champ, clues, p, CONTEXT);
  const fit = list.reduce((s, x) => s + x.v, 0),
    strong = edge(f.strength, p, champ);
  const fits = fit > model.stars.fits,
    wins = strong > model.stars.strong;
  const why = plays ? [feared ? "Target banned" : scrims[champ] > 0 && played[champ] === 0 ? "Scrims" : "Comfort"] : [];
  if (fits) {
    const said = speak(f, m, r, champ, list, 0.05, 1);
    why.push(...(said.length ? said : ["Fits"]));
  }
  if (wins) why.push(f.abroad[champ] > WINS_ABROAD ? "Wins in LCK and LPL" : "Winning");
  return { stars: Number(plays) + Number(fits) + Number(wins), fit, strong, why, fresh: played[champ] === 0 };
}
