/**
 * What a player brings to a draft, against everyone who plays his role in his league.
 *
 * Six measures were tried. A rating is only fair if it lasts, so each was taken from a player's odd series and again from
 * his even ones (pipeline/traits.py). Three agree with themselves and are shown: gold at 15, opening bans he draws, and
 * how many champions he brings. Three are luck and stay out: results off his comfort picks, new champions, and familiar
 * picks late in a series.
 */
import type { Book } from "./book";
import { ROLE_IDS, type Role, type Series } from "./log";
import { bansOf, OPENING_BANS } from "./scout";

const DAY = 86_400_000;
/** Fewer stage games than this and we do not rate anybody. */
const ENOUGH = 20;
/** Still playing: on stage within this many days. */
const ACTIVE = 150;

export const MEASURES = ["gold", "bans", "pool"] as const;
export type Measure = (typeof MEASURES)[number];

export interface Ranked {
  value: number;
  /** 1 is the highest among active players of the role in the league. */
  rank: number;
  of: number;
}
export type Rating = Record<Measure, Ranked | null>;

interface Record_ {
  role: Role;
  games: number;
  last: number;
  champs: Map<number, number>;
  gold: number[];
  bans: number;
}

const logFactorial = [0];
const lnF = (n: number): number => {
  for (let i = logFactorial.length; i <= n; i++) logFactorial.push(logFactorial[i - 1] + Math.log(i));
  return logFactorial[n];
};
const lnWays = (a: number, b: number) => lnF(a) - lnF(b) - lnF(a - b);

/** Expected number of different champions in `sample` of his games, so that playing more does not look like range. */
export function differentIn(champs: Iterable<number>, sample: number): number {
  const counts = [...champs],
    total = counts.reduce((a, b) => a + b, 0);
  return counts.reduce(
    (s, k) => s + 1 - (total - k >= sample ? Math.exp(lnWays(total - k, sample) - lnWays(total, sample)) : 0),
    0,
  );
}

/** Every player of one league, rated. Reads only what was public at the book's moment. */
export function ratings(book: Book, history: Series[], league: number): Map<string, Rating> {
  const seen = new Map<string, Record_>();
  for (const s of history) {
    if (s.league !== league) continue;
    for (const g of s.games)
      for (const side of [0, 1] as const) {
        const seats = g.seats[side],
          enemy = side === 0 ? g.red : g.blue;
        // A ban is aimed at whoever plays the champion, or else at the role that does.
        const aimed = [0, 0, 0, 0, 0];
        for (const c of bansOf(g, enemy).slice(0, OPENING_BANS)) {
          let w: number[] = seats.map((x) => book.played.get(x.pid)?.[c] ?? 0);
          if (!w.some(Boolean)) w = ROLE_IDS.map((r) => book.fill[r][c]);
          const all = w.reduce((a, b) => a + b, 0) || 1;
          w.forEach((v, r) => (aimed[r] += v / all));
        }
        for (const r of ROLE_IDS) {
          const { pid, champ } = seats[r];
          let x = seen.get(pid);
          if (!x) seen.set(pid, (x = { role: r, games: 0, last: 0, champs: new Map(), gold: [], bans: 0 }));
          x.role = r;
          x.games++;
          x.last = s.date;
          x.champs.set(champ, (x.champs.get(champ) ?? 0) + 1);
          x.bans += aimed[r];
          const gold = g.early[side]?.gold15[r];
          if (gold !== null && gold !== undefined) x.gold.push(gold);
        }
      }
  }
  const value: Record<Measure, (x: Record_) => number | null> = {
    gold: (x) => (x.gold.length >= ENOUGH / 2 ? x.gold.reduce((a, b) => a + b, 0) / x.gold.length : null),
    bans: (x) => x.bans / x.games,
    pool: (x) => differentIn(x.champs.values(), ENOUGH),
  };
  const out = new Map<string, Rating>();
  for (const r of ROLE_IDS) {
    const peers = [...seen].filter(([, x]) => x.role === r && x.games >= ENOUGH && x.last >= book.now - ACTIVE * DAY);
    for (const [pid] of peers) out.set(pid, { gold: null, bans: null, pool: null });
    for (const m of MEASURES) {
      const rows = peers.flatMap(([pid, x]) => {
        const v = value[m](x);
        return v === null ? [] : [{ pid, v }];
      });
      rows
        .sort((a, b) => b.v - a.v)
        .forEach(({ pid, v }, i) => (out.get(pid)![m] = { value: v, rank: i + 1, of: rows.length }));
    }
  }
  return out;
}
