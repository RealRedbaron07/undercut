/** A Fearless series: who is playing, which champions are burned, and what the rest of the series looks like. */
import model from "../data/model.json";
import { type Forecaster, type Moment, type Plan, preWeights, type Team } from "./forecast";
import { type Action, type Game, ROLE_IDS, type Role } from "./log";

export type Who = "us" | "them";

/** Draft order, from the point of view of the team with first pick (F) and the other one (S). */
export const STEPS: { pick: boolean; first: boolean }[] = [..."FSFSFS"]
  .map((t) => ({ pick: false, first: t === "F" }))
  .concat(
    [..."FSSFFS"].map((t) => ({ pick: true, first: t === "F" })),
    [..."SFSF"].map((t) => ({ pick: false, first: t === "F" })),
    [..."SFFS"].map((t) => ({ pick: true, first: t === "F" })),
  );

export interface DraftGame {
  no: number;
  /** Do we have first pick? Since 2026 this is separate from side. */
  weFirst: boolean;
  weBlue: boolean;
  /** Champions in draft order, bans and picks alike; null is a missed ban. */
  steps: (number | null)[];
  winner: Who | null;
  /** Who really played what, when this game comes from the archive. */
  seats?: { us: number[]; them: number[] };
  /** Who plays what, where a coach has corrected our guess. */
  plan?: Partial<Record<Who, Plan>>;
}

export const actor = (g: DraftGame, step: number): Who => (STEPS[step].first === g.weFirst ? "us" : "them");
export const picksOf = (g: DraftGame, who: Who): number[] =>
  g.steps.flatMap((c, i) => (c !== null && STEPS[i].pick && actor(g, i) === who ? [c] : []));
export const bansOf = (g: DraftGame, who: Who): (number | null)[] =>
  g.steps.flatMap((c, i) => (!STEPS[i].pick && actor(g, i) === who ? [c] : []));
export const isDone = (g: DraftGame): boolean => g.steps.length === 20;

export interface Rules {
  /** Champions still legal in the current game (not burned, banned or picked). */
  open: Uint8Array;
  /** Champions not burned in earlier games. */
  unburned: Uint8Array;
  /** Banned earlier in this series, so it was wanted. */
  rebanned: Uint8Array;
  bannedBy: Record<Who, Uint8Array>;
}

/** Hard Fearless: a champion picked by either team is gone for the rest of the series. Bans only last one game. */
export function rules(n: number, past: DraftGame[], now?: DraftGame): Rules {
  const unburned = new Uint8Array(n).fill(1),
    rebanned = new Uint8Array(n),
    bannedBy = { us: new Uint8Array(n), them: new Uint8Array(n) };
  for (const g of past)
    g.steps.forEach((c, i) => {
      if (c === null) return;
      if (STEPS[i].pick) unburned[c] = 0;
      else {
        rebanned[c] = 1;
        bannedBy[actor(g, i)][c] = 1;
      }
    });
  const open = unburned.slice();
  now?.steps.forEach((c) => {
    if (c !== null) open[c] = 0;
  });
  return { open, unburned, rebanned, bannedBy };
}

/**
 * Champions nobody can take in one game of the series. A pick is gone for good, the draft on the board included. A ban
 * only sits out the game it was made in, so it counts while that draft is running and not when we look further ahead.
 */
export function goneIn(game: number, past: DraftGame[], now: DraftGame): Set<number> {
  const gone = new Set([...past, now].flatMap((g) => [...picksOf(g, "us"), ...picksOf(g, "them")]));
  if (game === now.no && !now.winner)
    for (const c of [...bansOf(now, "us"), ...bansOf(now, "them")]) if (c !== null) gone.add(c);
  return gone;
}

export function moment(g: DraftGame, r: Rules, us: Team, them: Team, who: Who): Moment {
  const mine = { us, them }[who],
    other = who === "us" ? them : us;
  return {
    us: mine,
    them: other,
    open: r.open,
    rebanned: r.rebanned,
    game: g.no,
    slot: g.steps.filter((_, i) => STEPS[i].pick).length,
    first: g.weFirst === (who === "us"),
    ours: picksOf(g, who),
    theirs: picksOf(g, who === "us" ? "them" : "us"),
  };
}

/** The draft on the board from both sides of the table. They know their own plan. Ours they have to guess, like we do theirs. */
export function table(g: DraftGame, r: Rules, us: Team, them: Team): Record<Who, Moment> {
  const theirs = { ...them, plan: g.plan?.them };
  return {
    us: moment(g, r, { ...us, plan: g.plan?.us }, theirs, "us"),
    them: moment(g, r, us, theirs, "them"),
  };
}

export function fromArchive(g: Game, usId: string): DraftGame {
  const weBlue = g.blue === usId;
  const weFirst = weBlue === g.blueFirst;
  const steps: (number | null)[] = [];
  const queue = g.actions.slice();
  // A handful of archived drafts have a missed ban; keep the fixed 20-step order by leaving a gap. Where the feed lists
  // the picks by seat there is no order to keep, so each team simply gets its own five.
  for (const s of STEPS) {
    const wantBlue = s.first === g.blueFirst;
    const fits = (a?: Action) => a !== undefined && a.pick === s.pick && a.blue === wantBlue;
    const i = g.drafted ? (fits(queue[0]) ? 0 : -1) : queue.findIndex(fits);
    steps.push(i < 0 ? null : queue.splice(i, 1)[0].champ);
  }
  return {
    no: g.no,
    weFirst,
    weBlue,
    steps,
    winner: g.blueWon === weBlue ? "us" : "them",
    seats: { us: g.seats[weBlue ? 0 : 1].map((s) => s.champ), them: g.seats[weBlue ? 1 : 0].map((s) => s.champ) },
  };
}

export interface Ahead {
  game: number;
  /** Chance this game is played at all: a series can end before it. */
  played: number;
  /** Calibrated chance that each champion is still open when this game starts. */
  open: Float64Array;
  /** The same before calibration. */
  raw: Float64Array;
  /** Chance that each seat ends up on each champion in this game, if it is played. */
  picks: Record<Who, Float64Array[]>;
  /** Share of each player's usual pool that is still open. */
  left: Record<Who, number[]>;
}

/** The draft in progress. A pick is gone for the series; a banned champion only sits this game out. */
export interface Underway {
  picked: Uint8Array;
  banned: Uint8Array;
  /** Chance that each seat has not picked yet. */
  empty: Record<Who, number[]>;
}

export function underway(f: Forecaster, g: DraftGame, us: Team, them: Team): Underway {
  const picked = new Uint8Array(f.n),
    banned = new Uint8Array(f.n);
  g.steps.forEach((c, i) => {
    if (c !== null) (STEPS[i].pick ? picked : banned)[c] = 1;
  });
  return { picked, banned, empty: { us: f.empty(picksOf(g, "us"), us), them: f.empty(picksOf(g, "them"), them) } };
}

const logit = (p: number) => {
  const q = Math.min(0.996, Math.max(0.004, p));
  return Math.log(q / (1 - q));
};

/** Chance gone, as it really turned out in 2025 for the same raw number. Certainties stay certain. */
export function gone(raw: number): number {
  if (raw < 1e-9) return 0;
  if (raw > 1 - 1e-9) return 1;
  const [a, b] = model.gone_curve;
  return 1 / (1 + Math.exp(-(a + b * logit(raw))));
}

/**
 * Play the rest of the series forward in expectation. Each champion carries a chance of still being open; every
 * likely pick lowers it for both teams from then on. Port of look_ahead() in pipeline/forecast.py.
 */
export function lookAhead(
  f: Forecaster,
  us: Team,
  them: Team,
  unburned: Uint8Array,
  first: number,
  last: number,
  played?: number[],
  draft?: Underway,
): Ahead[] {
  const { n } = f;
  const open = Float64Array.from(unburned);
  const all = new Uint8Array(n).fill(1);
  const seats = ROLE_IDS.flatMap((r) =>
    (["them", "us"] as const).map((who) => ({ r, who, pid: { us, them }[who].pids[r] })),
  ).map((s) => ({
    ...s,
    habit: f.habit(s.pid, s.r),
    legal: f.legal(s.pid, s.r, all),
    usual: f.pool(s.pid, s.r, all),
  }));
  const mix = model.mix;
  const out: Ahead[] = [];
  for (let game = first; game <= last; game++) {
    const w = preWeights(game);
    const raw = open.slice(),
      start = raw.map((a) => 1 - gone(1 - a));
    const left: Ahead["left"] = { us: [], them: [] },
      picks: Ahead["picks"] = { us: [], them: [] };
    for (const s of seats) left[s.who][s.r] = s.usual.reduce((t, v, c) => t + v * start[c], 0);
    const live = game === first ? draft : undefined;
    if (live) for (let c = 0; c < n; c++) if (live.picked[c]) open[c] = 0;
    for (const { r, who, habit, legal } of seats) {
      const can = live ? open.map((v, c) => (live.banned[c] ? 0 : v)) : open;
      const total = (v: ArrayLike<number>) => {
        let t = 1e-9;
        for (let c = 0; c < n; c++) t += v[c] * can[c];
        return t;
      };
      const own = total(habit.own),
        meta = total(f.meta[r]),
        home = total(f.home[r]),
        alike = total(habit.alike),
        hot = total(f.metaFast[r]);
      const q = new Float64Array(n);
      let top = -Infinity;
      for (let c = 0; c < n; c++) {
        const seen = can[c] > 1e-6 ? 1 : 0;
        const pool =
          seen *
          ((mix.own * habit.own[c]) / own +
            (mix.meta * f.meta[r][c]) / meta +
            (mix.home * f.home[r][c]) / home +
            (mix.alike * habit.alike[c]) / alike);
        q[c] =
          w.pool * Math.log(pool + 0.002) +
          w.hot * Math.log((seen * f.metaFast[r][c]) / hot + 0.002) +
          w.contested * Math.log(f.contested[c] + 0.02) +
          w.winning * habit.winning[c] +
          w.abroad * f.abroad[c];
        if (q[c] > top) top = q[c];
      }
      const weight = live ? live.empty[who][r] : 1;
      let sum = 1e-12;
      for (let c = 0; c < n; c++) sum += q[c] = legal[c] ? Math.exp(q[c] - top) * can[c] : 0;
      for (let c = 0; c < n; c++) {
        q[c] *= weight / sum;
        open[c] = Math.max(0, open[c] - q[c]);
      }
      picks[who][r] = q;
    }
    out.push({ game, played: played?.[game - first] ?? 1, open: start, raw, picks, left });
  }
  return out;
}

/**
 * If a champion survives the current game: the chance this team plays it in one of the games that follow. A game that
 * may never be played counts for less, and in the last game of a series there is no later. Port of later_want().
 */
export function laterWant(ahead: Ahead[], who: Who): Float64Array {
  const next = ahead[1];
  if (!next) return new Float64Array(ahead[0]?.raw.length ?? 0);
  return next.raw.map((open, c) =>
    Math.min(
      1,
      ahead.slice(1).reduce((t, a) => t + a.played * a.picks[who].reduce((s, p) => s + p[c], 0), 0) /
        Math.max(open, 1e-6),
    ),
  );
}

export const roleName: Record<Role, string> = { 0: "Top", 1: "Jungle", 2: "Mid", 3: "Bot", 4: "Support" };
