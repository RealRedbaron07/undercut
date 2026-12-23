import { describe, expect, it } from "vitest";
import { banList, bestPerRole, pickList, poolOf, type Table } from "../src/engine/advice";
import { Book } from "../src/engine/book";
import { flip, Forecaster } from "../src/engine/forecast";
import { type Game, type Log, ROLE_IDS, type Role, type Series } from "../src/engine/log";
import { type DraftGame, lookAhead, moment, rules, underway } from "../src/engine/series";

/** A tiny league: eight champions per role, two teams, no real data. Champion c belongs to role c % 5. */
const N = 40;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 0, 31);
const of = (r: number, k: number) => ((((k % 8) + 8) % 8) * 5 + r) as number;
const makeGame = (no: number, k: number): Game => {
  const seats = (team: string, shift: number) => ROLE_IDS.map((r) => ({ pid: team + r, champ: of(r, k + shift) }));
  const blue = seats("a", 0),
    red = seats("b", 1);
  const ban = (blueSide: boolean, r: number) => ({ pick: false, blue: blueSide, champ: of(r, k + 3) });
  const order = [0, 5, 6, 1, 2, 7, 8, 3, 4, 9];
  const all = [...blue, ...red];
  return {
    id: `g${no}-${k}`,
    no,
    patch: null,
    blue: "A",
    red: "B",
    blueFirst: true,
    blueWon: k % 3 !== 0,
    seconds: 1800,
    seats: [blue, red],
    actions: [
      ...[0, 1, 2].flatMap((r) => [ban(true, r), ban(false, r + 2)]),
      ...order.map((i) => ({ pick: true, blue: i < 5, champ: all[i].champ })),
    ],
    early: [null, null],
  };
};
const history: Series[] = Array.from({ length: 10 }, (_, i) => ({
  id: `s${i}`,
  date: NOW - (30 - 3 * i) * DAY,
  league: 0,
  event: "Test",
  stage: "",
  bestOf: 3,
  games: [makeGame(1, 2 * i), makeGame(2, 2 * i + 1)],
}));
const log: Log = {
  champs: Array.from({ length: N }, (_, id) => ({
    id,
    name: `C${id}`,
    key: `C${id}`,
    phys: id % 2 ? 0.9 : 0.1,
    weight: 0.2,
  })),
  teams: new Map(),
  players: new Map(),
  leagues: ["Test"],
  series: history,
};
const f = new Forecaster(new Book(log, NOW, 0, history));
const us = { id: "A", pids: ROLE_IDS.map((r) => `a${r}`) },
  them = { id: "B", pids: ROLE_IDS.map((r) => `b${r}`) };
/** Five players nobody has seen on stage. */
const ROOKIES = { id: "C", pids: ROLE_IDS.map((r) => `c${r}`) };

/** Game 2 of a series: Game 1 burned ten champions, and a draft is under way. */
const game1: DraftGame = {
  no: 1,
  weFirst: true,
  weBlue: true,
  winner: "us",
  steps: [30, 31, 32, 33, 34, 35, 0, 5, 1, 6, 2, 7, 36, 37, 38, 39, 3, 8, 4, 9],
};
const stand = (steps: number[]) => {
  const now: DraftGame = { no: 2, weFirst: true, weBlue: true, winner: null, steps };
  const legal = rules(N, [game1], now);
  const m = moment(now, legal, us, them, "us");
  const ahead = lookAhead(f, us, them, legal.unburned, 2, 5, [1, 1, 1, 0.6, 0.3], underway(f, now, us, them));
  return { legal, ahead, table: { f, m, theirs: flip(m), ahead } satisfies Table };
};
const BANS = [30, 31, 32, 33, 34, 35];

describe("what the app tells a coach to do", () => {
  it("never suggests a champion that is burned, banned or taken", () => {
    const { legal, table } = stand([...BANS, 10, 16]);
    const suggested = [
      ...pickList(table, 5).map((p) => p.champ),
      ...bestPerRole(table).map((p) => p.champ),
      ...banList(f, table.theirs, table.m, 5).flatMap((b) => [b.champ, ...b.instead]),
    ];
    expect(suggested.length).toBeGreaterThan(8);
    for (const c of suggested) expect(legal.open[c]).toBe(1);
  });
  it("puts more stars first, and never more than three", () => {
    const stars = pickList(stand(BANS).table, 5).map((p) => p.stars);
    expect(stars).toEqual([...stars].sort((a, b) => b - a));
    for (const s of stars) expect([0, 1, 2, 3]).toContain(s);
  });
  it("gives every star a reason a person can read", () => {
    for (const p of pickList(stand(BANS).table, 5)) expect(p.why.length > 0).toBe(p.stars > 0);
  });
  it("offers one pick for each role still open, and none for a role already filled", () => {
    expect(bestPerRole(stand(BANS).table).map((p) => p.role)).toEqual([0, 1, 2, 3, 4]);
    // Champion 11 can only be a jungler here.
    expect(bestPerRole(stand([...BANS, 11, 16]).table).map((p) => p.role)).toEqual([0, 2, 3, 4]);
  });
  it("gives the star for a role to a champion that player really brings", () => {
    for (const p of bestPerRole(stand(BANS).table)) expect(poolOf(f, us, p.role).champs.has(p.champ)).toBe(true);
  });
  it("says so when it has hardly seen a player, instead of calling his pool empty", () => {
    const known = poolOf(f, us, 2);
    expect([known.few, known.games]).toEqual([false, 20]);
    const rookie = poolOf(f, ROOKIES, 2);
    expect([rookie.few, rookie.games]).toEqual([true, 0]);
    // All it can go on is what mid laners play.
    expect(rookie.champs.size).toBeGreaterThan(5);
    for (const c of rookie.champs) expect(c % 5).toBe(2);
  });
  it("warns when a player has never shown a champion on stage", () => {
    const { legal, ahead, table } = stand(BANS);
    expect(pickList(table, 5).some((p) => p.fresh)).toBe(false);
    const now = { ...game1, no: 2, winner: null, steps: BANS };
    const m = moment(now, legal, ROOKIES, them, "us");
    const picks = pickList({ f, m, theirs: flip(m), ahead }, 5);
    expect(picks.length).toBeGreaterThan(0);
    expect(picks.every((p) => p.fresh)).toBe(true);
  });
  it("never answers a ban with the banned champion", () => {
    const { table } = stand([]);
    for (const b of banList(f, table.theirs, table.m, 5)) expect(b.instead).not.toContain(b.champ);
  });
});

describe("matches from other leagues", () => {
  const row = (k: number) => ROLE_IDS.map((r) => of(r, k));
  const abroad = (date: number) => ({
    date,
    seats: [row(6), row(7)] as [number[], number[]],
    bans: row(5),
    picks: row(6),
  });
  const see = (date: number) => new Forecaster(new Book({ ...log, outside: [abroad(date)] }, NOW, 0, history));
  const more = see(NOW - 2 * DAY);
  it("move what is popular", () => {
    expect(more.meta[2][of(2, 6)]).toBeGreaterThan(f.meta[2][of(2, 6)]);
    expect(more.presence[of(2, 5)]).toBeGreaterThan(f.presence[of(2, 5)] * 0.99);
  });
  it("say nothing about any player or team", () => {
    for (const team of [us, them])
      for (const r of ROLE_IDS)
        for (const key of ["own", "played", "wins", "recent"] as const)
          expect(more.habit(team.pids[r], r)[key]).toEqual(f.habit(team.pids[r], r)[key]);
    expect(more.book.rating("A")).toBe(f.book.rating("A"));
  });
  it("count only once they have been played", () => {
    expect(see(NOW + DAY).meta).toEqual(f.meta);
  });
});

describe("the rest of the series", () => {
  it("only ever loses champions, and never brings a burned one back", () => {
    const { ahead } = stand(BANS);
    for (let k = 1; k < ahead.length; k++)
      for (let c = 0; c < N; c++) expect(ahead[k].open[c]).toBeLessThanOrEqual(ahead[k - 1].open[c] + 1e-9);
    for (const c of game1.steps.slice(6, 12)) expect(ahead.at(-1)!.open[c!]).toBe(0);
  });
  it("counts champions a player has never shown as unlikely, not impossible", () => {
    const m = stand(BANS).table.m;
    const p = f.live(m, 1 as Role, f.roles(m.theirs, m.them)).p;
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
});
