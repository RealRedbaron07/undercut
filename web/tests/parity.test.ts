import { existsSync, readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import model from "../src/data/model.json";
import { Book, historyBefore } from "../src/engine/book";
import { edge, fitEdge } from "../src/engine/explain";
import { flip, Forecaster, ifLeftOpen, type Moment } from "../src/engine/forecast";
import { decode, decodeElsewhere, ROLE_IDS, type RawLog, type Role } from "../src/engine/log";
import { chancePlayed } from "../src/engine/odds";
import { laterWant, lookAhead, type Underway } from "../src/engine/series";

/**
 * The browser engine must give the same answers as the Python that was backtested, or the published
 * accuracy would describe a different program. These files hold GRID-derived data, so they are built
 * locally (`make data`) and the suite skips itself on a clone without them.
 */
const at = (path: string) => new URL(path, import.meta.url);
const LOG = at("../public/data/drafts.json"),
  ELSEWHERE = at("../public/data/elsewhere.bin"),
  GOLDEN = at("./golden.json");
const ready = existsSync(LOG) && existsSync(GOLDEN);

type Top = [champ: number, value: number][];
interface Golden {
  series: string;
  game: number;
  step: number;
  kind: string;
  team: string;
  enemy: string;
  open: number[];
  live: Top[];
  pre: Top[];
  who: number[];
  theirs: Top;
  ban: Top;
  elo: number[];
  ahead: number[][];
  best_of: number;
  score: [number, number];
  played: number[];
  leave_now: Top;
  leave_later: Top;
  /** Role of the real pick, how well it fitted, and how much stronger it was than the other options. */
  fit: [Role, number, number] | null;
  strength: number[];
  abroad: number[];
  with_first: number[];
  into_first: number[];
}

describe.skipIf(!ready)("TypeScript engine matches the backtested Python", () => {
  const bytes = ready && existsSync(ELSEWHERE) ? readFileSync(ELSEWHERE) : null;
  const more = decodeElsewhere(bytes && new Uint8Array(bytes).buffer);
  const log = ready ? decode(JSON.parse(readFileSync(LOG, "utf8")) as RawLog, more) : null!;
  const golden = ready ? (JSON.parse(readFileSync(GOLDEN, "utf8")) as Golden[]) : [];
  let deep = 0;
  // Seats are walked in Python's order only when the team to act is on red, so make sure that case is really covered.
  afterAll(() => expect(deep).toBeGreaterThanOrEqual(3));

  it.each(golden.map((g) => [`${g.series} game ${g.game} step ${g.step}`, g] as const))("%s", (_, g) => {
    const s = log.series.find((x) => x.id === g.series)!;
    const f = new Forecaster(new Book(log, s.date, s.league, historyBefore(log, s.id)));
    const n = log.champs.length;
    const used = new Uint8Array(n),
      rebanned = new Uint8Array(n),
      bannedBefore = new Uint8Array(n);
    for (const game of s.games.filter((x) => x.no < g.game)) {
      for (const side of game.seats) for (const seat of side) used[seat.champ] = 1;
      for (const a of game.actions)
        if (!a.pick) {
          rebanned[a.champ] = 1;
          if ((a.blue ? game.blue : game.red) === g.team) bannedBefore[a.champ] = 1;
        }
    }
    const game = s.games.find((x) => x.no === g.game)!;
    const blue = game.blue === g.team;
    const seats = (b: boolean) => game.seats[b ? 0 : 1].map((x) => x.pid);
    const open = used.map((u) => (u ? 0 : 1)),
      free = open.slice();
    const past = game.actions.slice(0, g.step);
    for (const a of past) open[a.champ] = 0;
    const m: Moment = {
      us: { id: g.team, pids: seats(blue) },
      them: { id: g.enemy, pids: seats(!blue) },
      open,
      rebanned,
      game: g.game,
      slot: past.filter((a) => a.pick).length,
      first: game.blueFirst === blue,
      ours: past.filter((a) => a.pick && a.blue === blue).map((a) => a.champ),
      theirs: past.filter((a) => a.pick && a.blue !== blue).map((a) => a.champ),
    };
    const close = (got: ArrayLike<number>, want: Top) => want.forEach(([c, v]) => expect(got[c]).toBeCloseTo(v, 6));
    const same = (got: ArrayLike<number>, want: number[], step = 1) =>
      want.forEach((v, i) => expect(got[i * step]).toBeCloseTo(v, 6));

    // What the book says about champions and teams.
    same([f.book.rating(g.team), f.book.rating(g.enemy)], g.elo);
    same(f.strength, g.strength, 9);
    same(f.abroad, g.abroad, 9);
    const c = game.actions[g.step].champ;
    same(f.draftedWith(3, c, 4), g.with_first, 9);
    same(f.draftedInto(0, c, 0), g.into_first, 9);

    // The forecasts.
    same(f.empty(m.ours, m.us), g.open);
    ROLE_IDS.forEach((r) => close(f.live(m, r).p, g.live[r]));
    ROLE_IDS.forEach((r) => close(f.before(m.us.pids[r], r, free, rebanned, g.game), g.pre[r]));
    close(f.wish(flip(m)), g.theirs);
    close(f.ban(m, bannedBefore), g.ban);
    const next = f.next(m);
    const role = g.who.map((v, r) => v * next.openRole[r]);
    same(
      next.role,
      role.map((v) => v / role.reduce((a, b) => a + b, 0)),
    );
    if (g.fit) {
      const { clues, p } = f.live(m, g.fit[0]);
      expect(fitEdge(m, c, clues, p)).toBeCloseTo(g.fit[1], 6);
      expect(edge(f.strength, p, c)).toBeCloseTo(g.fit[2], 6);
    }

    // The rest of the series, seen from the middle of this draft.
    const played = chancePlayed(f, g.team, g.enemy, { bestOf: g.best_of, us: g.score[0], them: g.score[1] });
    same(played, g.played);
    close(f.wish(flip(m)).map(ifLeftOpen), g.leave_now);
    // The look-ahead orders seats as Python did: blue, then red, role by role. Only check it when that is them, then us.
    if (!blue) {
      lookAhead(f, m.us, m.them, free, g.game, 5).forEach((x, k) => same(x.raw, g.ahead[k], 7));
      const mask = (pick: boolean) => {
        const v = new Uint8Array(n);
        for (const a of past) if (a.pick === pick) v[a.champ] = 1;
        return v;
      };
      const draft: Underway = {
        picked: mask(true),
        banned: mask(false),
        empty: { us: f.empty(m.ours, m.us), them: f.empty(m.theirs, m.them) },
      };
      close(laterWant(lookAhead(f, m.us, m.them, free, g.game, g.best_of, played, draft), "them"), g.leave_later);
      deep++;
    }
  });
});

describe("model file", () => {
  it("has a weight for every clue at every stage", () => {
    expect(model.what_live.map((late) => late.length)).toEqual([3, 3]);
    for (const w of [...model.what_live.flat(), ...model.what_pre, model.who, model.ban1, model.ban2])
      for (const v of Object.values(w)) expect(Number.isFinite(v)).toBe(true);
  });
  it("knows which clues are about the draft on the board", () => {
    for (const clue of model.context) expect(Object.keys(model.what_live[0][0])).toContain(clue);
  });
});
