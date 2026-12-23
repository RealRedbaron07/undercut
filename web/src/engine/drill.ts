/** The drill: a real 2026 draft with 20 or more champions burned, stopped just before a pick. The model has not seen it either. */
import { buildWorld, type World } from "../state";
import { flip, topOf } from "./forecast";
import type { Log } from "./log";
import { actor, type DraftGame, fromArchive, moment, picksOf, rules, STEPS } from "./series";

export interface Round {
  world: World;
  game: DraftGame;
  /** The draft as far as it had gone. */
  shown: DraftGame;
  /** Champions played earlier in the series, in order. */
  burned: number[];
  /** Team about to pick. */
  team: string;
  options: number[];
  truth: number;
  model: number;
  chance: number;
}

const SEASON = Date.UTC(2026, 0, 1);
/** Late enough in a series that the obvious picks are gone. */
const LATE = 3;

export function makeRound(log: Log, seed: () => number, avoid: Set<string>): Round {
  const pool = log.series.filter((s) => s.date >= SEASON && s.games.some((g) => g.no >= LATE && g.drafted));
  for (;;) {
    const s = pool[Math.floor(seed() * pool.length)];
    const late = s.games.filter((g) => g.no >= LATE && g.drafted);
    const g = late[Math.floor(seed() * late.length)];
    if (avoid.has(g.id) || g.actions.length < 20) continue;
    const world = buildWorld(log, g.blue, g.red, s.id);
    // Line-ups can change between games, so seat the players who were really there.
    const seated: World = {
      ...world,
      us: { id: g.blue, pids: g.seats[0].map((x) => x.pid) },
      them: { id: g.red, pids: g.seats[1].map((x) => x.pid) },
    };
    const full = fromArchive(g, g.blue);
    const picks = STEPS.map((x, i) => (x.pick ? i : -1)).filter((i) => i >= 0);
    const step = picks[Math.floor(seed() * 9) + 1];
    const truth = full.steps[step];
    if (truth === null) continue;
    const shown: DraftGame = { ...full, steps: full.steps.slice(0, step), winner: null, seats: undefined };
    const past = s.games.filter((x) => x.no < g.no).map((x) => fromArchive(x, g.blue));
    const who = actor(shown, step);
    const m = moment(shown, rules(log.champs.length, past, shown), seated.us, seated.them, "us");
    const { p } = seated.f.next(who === "us" ? m : flip(m));
    const best = topOf(p, 6);
    const options = (best.includes(truth) ? best : [...best.slice(0, 5), truth])
      .map((c) => ({ c, k: seed() }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.c);
    avoid.add(g.id);
    return {
      world: seated,
      game: full,
      shown,
      burned: past.flatMap((x) => [...picksOf(x, "us"), ...picksOf(x, "them")]),
      team: who === "us" ? g.blue : g.red,
      options,
      truth,
      model: best[0],
      chance: p[truth],
    };
  }
}
