import { describe, expect, it } from "vitest";
import { Book } from "../src/engine/book";
import { Forecaster } from "../src/engine/forecast";
import { banHabits } from "../src/engine/early";
import { type Action, type Game, type Log, ROLE_IDS, type Series } from "../src/engine/log";
import { differentIn, ratings } from "../src/engine/players";

/** Two teams, ten champions per team, no real data: "a" always plays 0-4, "b" switches between 5-9 and 10-14. */
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 1);
const ban = (blue: boolean, champ: number): Action => ({ pick: false, blue, champ });
const game = (k: number): Game => {
  const blue = ROLE_IDS.map((r) => ({ pid: `a${r}`, champ: r })),
    red = ROLE_IDS.map((r) => ({ pid: `b${r}`, champ: 5 + r + (k % 2) * 5 }));
  return {
    id: `g${k}`,
    no: 1,
    patch: null,
    blue: "A",
    red: "B",
    blueFirst: true,
    blueWon: true,
    seconds: 1800,
    seats: [blue, red],
    // Red opens on the mid laner's champion every game, and closes on the support's.
    actions: [
      ...[20, 21, 22].flatMap((c, i) => [ban(true, c), ban(false, i === 0 ? 2 : 23 + i)]),
      ...[ban(false, 4), ban(true, 27), ban(false, 28), ban(true, 29)],
    ],
    early: [{ gold15: [300, 0, 100, 0, 0] }, { gold15: [-300, 0, -100, 0, 0] }].map((e) => ({
      top: null,
      mid: null,
      bot: null,
      invade: null,
      start: null,
      dragon: null,
      grubs: null,
      herald: null,
      tower: null,
      ganks: [0, 0, 0, 0, 0],
      ...e,
    })) as Game["early"],
    drafted: true,
  };
};
const history: Series[] = Array.from({ length: 24 }, (_, i) => ({
  id: `s${i}`,
  date: NOW - (24 - i) * DAY,
  league: 0,
  event: "Test",
  stage: "",
  bestOf: 1,
  games: [game(i)],
}));
const log: Log = {
  champs: Array.from({ length: 30 }, (_, id) => ({ id, name: `C${id}`, key: `C${id}`, phys: 0.5, weight: 0.2 })),
  teams: new Map(),
  players: new Map(),
  leagues: ["Test"],
  series: history,
  elsewhere: [],
};
const book = new Book(log, NOW, 0, history);

describe("player ratings", () => {
  const rated = ratings(book, history, 0);
  it("ranks a player against his own role only", () => {
    expect(rated.get("a0")!.gold).toEqual({ value: 300, rank: 1, of: 2 });
    expect(rated.get("b0")!.gold).toEqual({ value: -300, rank: 2, of: 2 });
  });
  it("aims a ban at the player who plays the champion, and only counts the opening ones", () => {
    expect(rated.get("a2")!.bans!.value).toBeCloseTo(1, 9);
    expect(rated.get("a4")!.bans!.value).toBeCloseTo(0, 9);
  });
  it("counts champions, not games", () => {
    expect(rated.get("a1")!.pool!.value).toBeCloseTo(1, 9);
    expect(rated.get("b1")!.pool!.value).toBeCloseTo(2, 9);
    // Twenty games on twenty champions show twenty; forty games on the same twenty show fewer in any twenty of them.
    expect(differentIn(Array(20).fill(1), 20)).toBeCloseTo(20, 9);
    expect(differentIn(Array(20).fill(2), 20)).toBeLessThan(16);
  });
  it("does not rate somebody it has hardly seen, or who stopped playing", () => {
    expect(ratings(book, history.slice(0, 10), 0).size).toBe(0);
    const later = new Book(log, NOW + 400 * DAY, 0, history);
    expect(ratings(later, history, 0).size).toBe(0);
  });
});

describe("ban habits", () => {
  it("keep the first three apart from the last two", () => {
    const { opening, closing } = banHabits(new Forecaster(book), history, "B", "A");
    expect(opening.map((x) => x.champ)).toContain(2);
    expect(opening.map((x) => x.champ)).not.toContain(4);
    expect(closing.map((x) => x.champ).sort()).toEqual([28, 4]);
  });
});
