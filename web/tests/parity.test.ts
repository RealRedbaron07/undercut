import { existsSync, readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { Book, historyBefore } from "../src/engine/book";
import { flip, Forecaster, ifLeftOpen, softmax, type Moment } from "../src/engine/forecast";
import model from "../src/data/model.json";
import { chancePlayed } from "../src/engine/odds";
import { laterWant, lookAhead, type Underway } from "../src/engine/series";
import { fitEdge } from "../src/engine/explain";
import { decode, ROLE_IDS, type RawLog, type Role } from "../src/engine/log";

/**
 * The browser engine must give the same answers as the Python that was backtested, or the published
 * accuracy would describe a different program. Both files hold GRID-derived data, so they are built
 * locally (`make data`) and the suite skips itself on a clone without them.
 */
const LOG = new URL("../public/data/drafts.json", import.meta.url),
  GOLDEN = new URL("./golden.json", import.meta.url);
const ready = existsSync(LOG) && existsSync(GOLDEN);

interface Golden {
  series: string;
  game: number;
  step: number;
  kind: string;
  team: string;
  enemy: string;
  open: number[];
  live: [number, number][][];
  pre: [number, number][][];
  who: number[];
  theirs: [number, number][];
  ban1: [number, number][];
  ban2: [number, number][];
  elo: [number, number];
  syn: number[];
  form: number[];
  ahead: number[][];
  best_of: number;
  score: [number, number];
  played: number[];
  leave_now: [number, number][];
  leave_later: [number, number][];
  /** Role of the real pick, and how well it fitted. */
  fit: [Role, number] | null;
}

describe.skipIf(!ready)("TypeScript engine matches the backtested Python", () => {
  const log = ready ? decode(JSON.parse(readFileSync(LOG, "utf8")) as RawLog) : null!;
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
    const close = (p: ArrayLike<number>, want: [number, number][]) =>
      want.forEach(([c, v]) => expect(p[c]).toBeCloseTo(v, 6));

    expect(f.book.rating(g.team)).toBeCloseTo(g.elo[0], 6);
    const enemy = f.roles(m.theirs, m.them);
    ROLE_IDS.forEach((r) => close(f.live(m, r, enemy).p, g.live[r]));
    ROLE_IDS.forEach((r) => close(f.before(m.us.pids[r], r, free, rebanned, g.game), g.pre[r]));
    close(f.wish(flip(m)), g.theirs);
    close(f.ban(m, bannedBefore, false), g.ban1);
    close(f.ban(m, bannedBefore, true), g.ban2);
    const mine = f.roles(m.ours, m.us);
    ROLE_IDS.forEach((r) => expect(mine.reduce((t, row) => t + row[r], 0)).toBeCloseTo(g.open[r], 6));
    const next = f.next(m);
    const who = softmax(
      Float64Array.from(g.who),
      Uint8Array.from(next.openRole, (v) => (v > 0.02 ? 1 : 0)),
    );
    const scaled = who.map((v, r) => v * next.openRole[r]);
    const total = scaled.reduce((a, b) => a + b, 0);
    next.role.forEach((v, r) => expect(v).toBeCloseTo(scaled[r] / total, 6));
    // The look-ahead orders seats as Python did: blue, then red, role by role. Only check it when that is them, then us.
    if (!blue)
      lookAhead(f, m.us, m.them, free, g.game, 5).forEach((x, k) =>
        g.ahead[k].forEach((v, i) => expect(x.raw[i * 7]).toBeCloseTo(v, 6)),
      );

    // The rest of the series, seen from the middle of this draft.
    const played = chancePlayed(f, g.team, g.enemy, { bestOf: g.best_of, us: g.score[0], them: g.score[1] });
    g.played.forEach((v, i) => expect(played[i]).toBeCloseTo(v, 6));
    close(f.wish(flip(m)).map(ifLeftOpen), g.leave_now);
    if (!blue) {
      const mask = (pick: boolean) => {
        const v = new Uint8Array(n);
        for (const a of past) if (a.pick === pick) v[a.champ] = 1;
        return v;
      };
      const empty = (roles: number[][]) =>
        ROLE_IDS.map((r) => Math.min(1, Math.max(0, 1 - roles.reduce((t, row) => t + row[r], 0))));
      const draft: Underway = {
        picked: mask(true),
        banned: mask(false),
        empty: { us: empty(mine), them: empty(enemy) },
      };
      close(laterWant(lookAhead(f, m.us, m.them, free, g.game, g.best_of, played, draft), "them"), g.leave_later);
      deep++;
    }

    const c = game.actions[g.step].champ;
    if (g.fit) {
      const { clues, p } = f.live(m, g.fit[0], enemy);
      expect(fitEdge(m, c, clues, p)).toBeCloseTo(g.fit[1], 6);
    }
    expect(f.form[c]).toBeCloseTo(g.form[0], 6);
    g.syn.forEach((v, k) => {
      if (k !== c) expect(f.synergy(c, k)).toBeCloseTo(v, 6);
    });
  });
});

describe("model file", () => {
  it("has a weight for every clue at every stage", () => {
    expect(model.what_live.map((late) => late.length)).toEqual([3, 3]);
    for (const w of [...model.what_live.flat(), ...model.what_pre])
      for (const v of Object.values(w)) expect(Number.isFinite(v)).toBe(true);
  });
});
