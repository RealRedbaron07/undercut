/** Acceptance tests for docs/specs/scrim-picks.md. Copy this file to web/tests/scrims.test.ts, then make it pass. */
import { describe, expect, it } from "vitest";
import { Book } from "../src/engine/book";
import { Forecaster } from "../src/engine/forecast";
import type { Game, Log, Role, Seat, Series } from "../src/engine/log";
import { parseScrims, SCRIM_WEIGHT, type ScrimPick } from "../src/engine/scrims";

const NAMES = [
  "Vi",
  "Ryze",
  "Cassiopeia",
  "Jarvan IV",
  "Miss Fortune",
  "K'Sante",
  "Nunu & Willump",
  "Karma",
  "Karthus",
];
const NAMES_ALL = [...NAMES, ...Array.from({ length: 21 }, (_, i) => `Filler ${String.fromCharCode(65 + i)}`)];
const id = (name: string) => NAMES_ALL.indexOf(name);
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 20);

const seats = (team: string, from: number): Seat[] =>
  [0, 1, 2, 3, 4].map((r) => ({ pid: `${team}${r}`, champ: 9 + ((from + r) % 21) }));
const game = (no: number, from: number): Game => {
  const blue = seats("a", from),
    red = seats("b", from + 5);
  return {
    id: `g${no}`,
    no,
    patch: null,
    blue: "A",
    red: "B",
    blueFirst: true,
    blueWon: no % 2 === 0,
    seconds: 1800,
    seats: [blue, red],
    actions: [...blue, ...red].map((s, i) => ({ pick: true, blue: i < 5, champ: s.champ })),
    early: [null, null],
    drafted: false,
  };
};
const history: Series[] = [30, 20, 10].map((days, i) => ({
  id: `s${i}`,
  date: NOW - days * DAY,
  league: 0,
  event: "Test",
  stage: "",
  bestOf: 3,
  games: [game(1, i), game(2, i + 10)],
}));
const log: Log = {
  champs: NAMES_ALL.map((name, i) => ({ id: i, name, key: name, phys: 0.5, weight: 0.2 })),
  teams: new Map([
    ["A", { name: "Alpha", short: "ALP" }],
    ["B", { name: "Beta", short: "BET" }],
  ]),
  players: new Map(
    ["a", "b"].flatMap((t) =>
      ["Ace", "Bolt", "Cipher", "Dune", "Echo"].map((n, r) => [`${t}${r}`, t === "a" ? n : `${n} Two`]),
    ),
  ),
  leagues: ["Test"],
  series: history,
  elsewhere: [],
};
const teams = [
  { id: "A", pids: ["a0", "a1", "a2", "a3", "a4"] },
  { id: "B", pids: ["b0", "b1", "b2", "b3", "b4"] },
];
const parse = (text: string) => parseScrims(text, log, teams, NOW);
const forecaster = (scrims?: ScrimPick[]) => new Forecaster(new Book(log, NOW, 0, history, scrims));

describe("reading what a coach pastes", () => {
  it("takes commas, tabs and semicolons, and skips a header and empty lines", () => {
    const { picks, problems } = parse(
      "date,player,champion\n2026-12-18, Cipher, Ryze\n\n2026-12-17\tBolt\tVi\n2026-12-16;Echo;Karma;3\n",
    );
    expect(problems).toEqual([]);
    expect(picks).toEqual([
      { pid: "a2", role: 2, champ: id("Ryze"), date: Date.UTC(2026, 11, 18), games: 1 },
      { pid: "a1", role: 1, champ: id("Vi"), date: Date.UTC(2026, 11, 17), games: 1 },
      { pid: "a4", role: 4, champ: id("Karma"), date: Date.UTC(2026, 11, 16), games: 3 },
    ]);
  });
  it("lets the date go missing, and then means yesterday", () => {
    expect(parse("Cipher, Ryze").picks[0]).toMatchObject({ pid: "a2", champ: id("Ryze"), date: NOW - DAY, games: 1 });
  });
  it("knows how people really write names", () => {
    const names = (text: string) => parse(text).picks.map((p) => log.champs[p.champ].name);
    expect(names("cipher, cass\nBOLT, j4\ndune, mf\nace, ksante\nbolt, nunu\ncipher, RYZE ")).toEqual([
      "Cassiopeia",
      "Jarvan IV",
      "Miss Fortune",
      "K'Sante",
      "Nunu & Willump",
      "Ryze",
    ]);
  });
  it("says which line it could not read, and why, and still keeps the others", () => {
    const { picks, problems } = parse(
      "Cipher, Ryze\nNobody, Ryze\nCipher, Rize\nCipher, Kar\nCipher\n2026-13-45, Cipher, Vi",
    );
    expect(picks).toHaveLength(1);
    expect(problems.map((p) => [p.line, p.why])).toEqual([
      [2, "player"],
      [3, "champion"],
      [4, "champion"],
      [5, "columns"],
      [6, "date"],
    ]);
    expect(problems[1].guess).toBe("Ryze");
  });
});

describe("what scrims change", () => {
  const cass: ScrimPick = { pid: "a2", role: 2, champ: id("Cassiopeia"), date: NOW - DAY, games: 4 };
  const plain = forecaster(),
    informed = forecaster([cass]);

  it("makes the champion part of that player's own pool, at half the weight of a stage game", () => {
    expect(SCRIM_WEIGHT).toBe(0.5);
    expect(plain.habit("a2", 2).own[cass.champ]).toBe(0);
    expect(informed.habit("a2", 2).own[cass.champ]).toBeGreaterThan(0.1);
    expect(informed.habit("a2", 2).scrims[cass.champ]).toBe(4);
    // He still has not shown it on stage, and the app must keep saying so.
    expect(informed.habit("a2", 2).played[cass.champ]).toBe(0);
  });
  it("touches nobody else, and nothing about the meta", () => {
    for (const r of [0, 1, 3, 4] as Role[]) expect(informed.habit(`a${r}`, r)).toEqual(plain.habit(`a${r}`, r));
    expect(informed.habit("b2", 2)).toEqual(plain.habit("b2", 2));
    for (const key of ["fillShare", "strength", "abroad", "contested", "home", "meta"] as const)
      expect(informed[key]).toEqual(plain[key]);
    expect(informed.book.rating("A")).toBe(plain.book.rating("A"));
  });
  it("never reads the future: a scrim after the chosen moment does not count yet", () => {
    const later = forecaster([{ ...cass, date: NOW + DAY }]);
    expect(later.habit("a2", 2)).toEqual(plain.habit("a2", 2));
  });
  it("changes nothing at all without scrims", () => {
    expect(forecaster([]).habit("a2", 2)).toEqual(plain.habit("a2", 2));
  });
});
