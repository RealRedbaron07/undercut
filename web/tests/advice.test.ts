import { describe, expect, it } from "vitest";
import {
  answers,
  banList,
  bestPerRole,
  lineup,
  type PickAdvice,
  pickList,
  poolOf,
  type Table,
} from "../src/engine/advice";
import { Book } from "../src/engine/book";
import { flip, Forecaster } from "../src/engine/forecast";
import {
  decodeElsewhere,
  type Drafted,
  type Game,
  type Log,
  ROLE_IDS,
  type Role,
  type Series,
} from "../src/engine/log";
import { type DraftGame, lookAhead, moment, rules, table, underway } from "../src/engine/series";
import { blank, reduce, type State } from "../src/state";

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
    drafted: true,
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
  elsewhere: [],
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
/** Every other league plays a champion in each role that our player has never shown, with these results. */
const TREND = ROLE_IDS.map((r) => of(r + 1, 5) % N);
const trending = (over: number) =>
  new Forecaster(
    new Book(
      {
        ...log,
        elsewhere: Array.from({ length: 60 }, (): Drafted => ({
          day: (NOW - Date.UTC(2025, 0, 1)) / DAY - 3,
          home: -1,
          kind: "top",
          seats: [...TREND, ...ROLE_IDS.map((r) => of(r, 7))],
          fresh: Array(10).fill(1),
          earlyBans: [],
          lateBans: [],
          picks: [],
          over,
        })),
      },
      NOW,
      0,
      history,
    ),
  );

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
  it("puts what a player has shown on stage first when the stars are equal, however well the other one does", () => {
    const list = pickList({ ...stand(BANS).table, f: trending(0.5) }, 14);
    const stars = (fresh: boolean) => list.filter((p) => p.fresh === fresh).map((p) => p.stars);
    expect(stars(true).some((n) => stars(false).includes(n))).toBe(true);
    for (const [k, p] of list.entries())
      if (k && list[k - 1].stars === p.stars) expect(Number(list[k - 1].fresh)).toBeLessThanOrEqual(Number(p.fresh));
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
  it("never gives two players the same champion: the better line-up decides who gets a flex pick", () => {
    const even = { fit: 0, strong: 0, series: 0, ours: 0.1, why: [], fresh: false };
    const pick = (champ: number, role: Role, stars: number): PickAdvice => ({ ...even, champ, role, stars });
    const who = (...lists: PickAdvice[][]) => lineup(lists).map((p) => p.champ);
    // Both would take 7 first. The bot laner has something as good, so the mid laner gets it, and the other way round.
    expect(who([pick(7, 2, 2), pick(8, 2, 1)], [pick(7, 3, 2), pick(9, 3, 2)])).toEqual([7, 9]);
    expect(who([pick(7, 2, 2), pick(8, 2, 2)], [pick(7, 3, 2), pick(9, 3, 1)])).toEqual([8, 7]);
    // Nothing else to offer: better one good pick than the same one twice.
    expect(who([pick(7, 2, 2)], [pick(7, 3, 2)])).toEqual([7]);
  });
  it("stars the same pick on every page: with equal stars, the one he has shown on stage", () => {
    const pick = (champ: number, stars: number, fresh: boolean, ours: number): PickAdvice => ({
      ...{ fit: 0, strong: 0, series: 0, why: [], role: 2, champ, stars, fresh, ours },
    });
    const star = (...list: PickAdvice[]) => lineup([list]).map((p) => p.champ);
    expect(star(pick(1, 2, true, 0.6), pick(2, 2, false, 0.01))).toEqual([2]);
    // A star still counts for more than the stage.
    expect(star(pick(1, 3, true, 0.01), pick(2, 2, false, 0.6))).toEqual([1]);
  });
  it("answers a pick only with champions that player brings, however popular another one is", () => {
    const { legal } = stand(BANS),
      wide = trending(0);
    for (const r of [0, 1, 2, 3] as Role[]) {
      expect([legal.open[TREND[r]], wide.roleShare[r][TREND[r]] > 0.2]).toEqual([1, true]);
      const list = answers(wide, history, us, r, of(r, 1), legal.open, 8).map((a) => a.champ);
      expect(list.length).toBeGreaterThan(0);
      for (const c of list) expect(poolOf(wide, us, r).champs.has(c)).toBe(true);
    }
  });
  it("fills the roles that are still open, not one a flex pick has probably taken", () => {
    // One game in five, top and bot trade champions. So champion 10, already ours, is most likely our top laner.
    const trade = (g: Game, i: number): Game => ({
      ...g,
      seats: g.seats.map((seats) =>
        seats.map((x, r) => (i % 5 === 0 && (r === 0 || r === 3) ? { ...x, champ: seats[3 - r].champ } : x)),
      ) as Game["seats"],
    });
    const mixed = history.map((x, i) => ({ ...x, games: x.games.map((g, j) => trade(g, 2 * i + j)) }));
    const flexed = new Forecaster(new Book({ ...log, series: mixed }, NOW, 0, mixed));
    const { table: t } = stand([...BANS, 10, 16]);
    const top = flexed.empty(t.m.ours, t.m.us)[0];
    expect(top > 0.05 && top < 0.3).toBe(true);
    const roles = pickList({ ...t, f: flexed }, 14).map((p) => p.role);
    expect(roles).toContain(3);
    expect(roles).not.toContain(0);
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

describe("a coach who knows better who plays what", () => {
  // Champion 10 is a top laner in every game anybody has seen. Today he goes bot.
  const now: DraftGame = { ...game1, no: 2, winner: null, steps: [...BANS, 10, 16] };
  const legal = rules(N, [game1], now);
  const see = (plan?: DraftGame["plan"]) => table({ ...now, plan }, legal, us, them);
  const roles = (picks: PickAdvice[]) => new Set(picks.map((p) => p.role));
  const advise = (plan?: DraftGame["plan"]) => {
    const { us: m, them: theirs } = see(plan);
    return pickList({ f, m, theirs, ahead: stand(now.steps as number[]).ahead }, 10);
  };

  it("is believed, and the advice looks for the roles that are really open", () => {
    expect(f.roles([10], see().us.us)[0][0]).toBeGreaterThan(0.9);
    expect(f.roles([10], see({ us: { 10: 3 } }).us.us)[0]).toEqual([0, 0, 0, 1, 0]);
    expect([roles(advise()).has(0), roles(advise()).has(3)]).toEqual([false, true]);
    expect([roles(advise({ us: { 10: 3 } })).has(0), roles(advise({ us: { 10: 3 } })).has(3)]).toEqual([true, false]);
  });
  it("keeps his plan to himself: the forecast for the other side does not change", () => {
    const [open, secret] = [see(), see({ us: { 10: 3 } })];
    expect(secret.them.them.plan).toBeUndefined();
    expect(f.next(secret.them).p).toEqual(f.next(open.them).p);
    // What we know about their draft, they know too.
    expect(see({ them: { 16: 4 } }).them.us.plan).toEqual({ 16: 4 });
  });
  it("gives one seat to one champion", () => {
    const start = { now: { ...blank(1, true, true), steps: now.steps }, past: [] } as unknown as State;
    const said = (s: State, champ: number, role: Role) => reduce(s, { do: "plan", who: "us", champ, role });
    const s = said(said(said(start, 10, 3), 12, 3), 14, 4);
    expect(s.now.plan).toEqual({ us: { 12: 3, 14: 4 } });
  });
});

describe("matches from other leagues", () => {
  const row = (k: number) => ROLE_IDS.map((r) => of(r, k));
  const daysAgo = (days: number) => (NOW - Date.UTC(2025, 0, 1)) / DAY - days;
  const match = (more: Partial<Drafted> = {}): Drafted => ({
    day: daysAgo(2),
    home: -1,
    kind: "top",
    seats: [...row(6), ...row(7)],
    fresh: Array(10).fill(1),
    earlyBans: row(5),
    lateBans: row(4),
    picks: [],
    over: 0.5,
    ...more,
  });
  const read = (...elsewhere: Drafted[]) => new Forecaster(new Book({ ...log, elsewhere }, NOW, 0, history));
  const more = read(match());

  it("move what is popular", () => {
    expect(more.meta[2][of(2, 6)]).toBeGreaterThan(f.meta[2][of(2, 6)]);
  });
  it("say nothing about any player or team", () => {
    for (const team of [us, them])
      for (const r of ROLE_IDS)
        for (const key of ["own", "played", "wins", "recent", "winning"] as const)
          expect(more.habit(team.pids[r], r)[key]).toEqual(f.habit(team.pids[r], r)[key]);
    expect(more.book.rating("A")).toBe(f.book.rating("A"));
  });
  it("count only once they are safely over", () => {
    for (const day of [daysAgo(-1), daysAgo(0.1)]) expect(read(match({ day })).meta).toEqual(f.meta);
  });
  it("make a champion strong by results the teams' strength does not explain, wherever they come from", () => {
    const [won, lost] = [of(2, 6), of(2, 7)];
    expect(more.strength[won]).toBeGreaterThan(f.strength[won]);
    expect(more.strength[lost]).toBeLessThan(f.strength[lost]);
    // But only the best leagues say something about winning there.
    expect(more.abroad[won]).toBeGreaterThan(0);
    expect(read(match({ kind: "low" })).abroad[won]).toBe(0);
  });
  it("count one player's favourite for less than the same champion picked by many", () => {
    const star = read(match({ fresh: Array(10).fill(0.2) }));
    expect(star.meta[2][of(2, 6)]).toBeLessThan(more.meta[2][of(2, 6)]);
    expect(star.strength[of(2, 6)]).toBe(more.strength[of(2, 6)]);
  });
  it("take an early ban as a sign that a champion is wanted, and a late one as an answer to the draft", () => {
    const home = (early: number, late: number) => read(match({ home: 0, earlyBans: [early], lateBans: [late] }));
    const c = of(1, 2);
    expect(home(c, 0).contested[c]).toBeGreaterThan(home(0, c).contested[c]);
  });
  it("read the packed file, and shrug at one that is not there", () => {
    const bytes = new Uint8Array(35).fill(255);
    // Day 100 in fiftieths, a first division, not one of our leagues, blue won an even game.
    bytes.set([0x88, 0x13, 2, 255, 64, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xff, 0xff, 0xff, 0xff, 0xf7]);
    const [g, ...rest] = decodeElsewhere(bytes.buffer);
    expect(rest).toEqual([]);
    expect([g.day, g.kind, g.home, g.picks]).toEqual([100, "major", -1, []]);
    expect(g.over).toBeCloseTo(0.5, 1);
    expect(g.seats).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(g.fresh.slice(-2)).toEqual([1, 7 / 15]);
    expect(g.earlyBans).toEqual(Array(6).fill(-1));
    // A site without the file answers with nothing, or with its own front page.
    expect([decodeElsewhere(null), decodeElsewhere(new ArrayBuffer(1234))]).toEqual([[], []]);
  });
});

describe("games whose feed lists the picks by seat", () => {
  const seated = history.map((s) => ({ ...s, games: s.games.map((g) => ({ ...g, drafted: false })) }));
  const blind = new Forecaster(new Book({ ...log, series: seated }, NOW, 0, seated));
  it("still say who plays what, but nothing about the order", () => {
    expect(blind.habit("a2", 2).played).toEqual(f.habit("a2", 2).played);
    expect(blind.meta).toEqual(f.meta);
    expect(blind.book.order.flatMap((v) => [...v]).every((v) => v === 0)).toBe(true);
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
    const { p } = f.live(m, 1 as Role);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
});
