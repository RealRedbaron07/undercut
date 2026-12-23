/** A team's first 14 minutes in numbers, over the same recent games the scouting report uses. */
import type { Forecaster } from "./forecast";
import { type Early, type Game, plays, ROLE_IDS, type Role, type Series, sideOf } from "./log";
import { heat, type Mover, type Paths, type Stop, stops } from "./paths";
import { bansOf, OPENING_BANS, recentGames } from "./scout";

type Entry = { series: Series; game: Game };
const OBJECTIVES = ["dragon", "grubs", "herald", "tower"] as const;
export type Objective = (typeof OBJECTIVES)[number];

export interface EarlyGame {
  games: number;
  /** Average gold lead at 15 minutes per role, for the players who start now. */
  gold: number[];
  /** Share of games in which they get there first. */
  first: Record<Objective, number>;
  /** Early kills the jungler helped with, by the lane of the victim. Sums to 1. */
  ganks: number[];
}

const average = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

export function earlyGame(f: Forecaster, history: Series[], team: string, pids: string[]): EarlyGame {
  const { refs } = recentGames(history, team, f.book.now);
  const own = refs.flatMap(({ game }) => {
    const side = sideOf(game, team);
    const e = game.early[side];
    return e ? [{ e, seats: game.seats[side] }] : [];
  });
  const rate = (get: (e: Early) => number | null) =>
    average(own.map(({ e }) => get(e)).filter((v): v is number => v !== null));
  const gold = ROLE_IDS.map((r) =>
    average(
      own.filter((x) => x.seats[r].pid === pids[r]).flatMap(({ e }) => (e.gold15[r] === null ? [] : [e.gold15[r]!])),
    ),
  );
  const helped = ROLE_IDS.map((r) => own.reduce((t, { e }) => t + e.ganks[r], 0));
  const all = helped.reduce((a, b) => a + b, 0) || 1;
  return {
    games: own.length,
    gold,
    first: {
      dragon: rate((e) => e.dragon),
      grubs: rate((e) => e.grubs),
      herald: rate((e) => e.herald),
      tower: rate((e) => e.tower),
    },
    ganks: helped.map((v) => v / all),
  };
}

export interface BanRow {
  champ: number;
  games: Entry[];
}

/**
 * Who they ban, most often first, against us when we have met enough and against anyone otherwise. The first three bans
 * are made before a champion is on the board, the last two against the draft in front of them, so they are kept apart.
 */
export function banHabits(f: Forecaster, history: Series[], team: string, us: string) {
  const { refs } = recentGames(history, team, f.book.now);
  const met = refs.filter((x) => plays(x.series, us));
  const list = met.length >= 6 ? met : refs;
  const proof = [new Map<number, Entry[]>(), new Map<number, Entry[]>()];
  for (const x of list)
    bansOf(x.game, team).forEach((champ, k) => {
      const by = proof[k < OPENING_BANS ? 0 : 1];
      by.set(champ, [...(by.get(champ) ?? []), x]);
    });
  const rows = (by: Map<number, Entry[]>, k: number): BanRow[] =>
    [...by]
      .map(([champ, games]) => ({ champ, games }))
      .sort((a, b) => b.games.length - a.games.length)
      .slice(0, k);
  return { versusUs: list === met, of: list.length, opening: rows(proof[0], 6), closing: rows(proof[1], 4) };
}

export interface Movement {
  games: number;
  theirs: Stop[];
  league: Stop[];
}

/** Every recorded position of one of their players, on one side of the map, and of the league's players in that role. */
export function movement(
  f: Forecaster,
  history: Series[],
  paths: Paths,
  team: string,
  pid: string,
  role: Mover,
  blue: boolean,
): Movement {
  const { refs, league } = recentGames(history, team, f.book.now);
  const own = refs.filter((x) => (x.game.blue === team) === blue && x.game.seats[blue ? 0 : 1][role].pid === pid);
  return {
    games: own.length,
    theirs: own.flatMap((x) => stops(paths, x.game.id, blue, role)),
    league: league.flatMap((x) => stops(paths, x.game.id, blue, role)),
  };
}

/** Only where a player goes more than the rest of the league does. */
export function unusual(theirs: Float64Array, league: Float64Array): Float64Array {
  return theirs.map((v, i) => Math.max(0, v - 1.15 * league[i]));
}

export { heat, type Role };
