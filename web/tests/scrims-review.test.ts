import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { pickList, type Table } from "../src/engine/advice";
import { Book } from "../src/engine/book";
import { flip, Forecaster } from "../src/engine/forecast";
import { type Game, type Log, ROLE_IDS, type Role, type Series } from "../src/engine/log";
import { parseScrims, type ScrimPick } from "../src/engine/scrims";
import { lookAhead, moment, rules, underway, type DraftGame } from "../src/engine/series";
import { DeskContext, type Desk } from "../src/state";
import { futureWarning, ScrimsDialog } from "../src/ui/Scrims";

const N = 40;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 3);
const of = (role: number, offset: number) => (((offset % 8) * 5 + role) % N) as number;
const makeGame = (no: number, offset: number): Game => {
  const seats = (team: string, shift: number) =>
    ROLE_IDS.map((role) => ({ pid: team + role, champ: of(role, offset + shift) }));
  const blue = seats("a", 0);
  const red = seats("b", 1);
  const all = [...blue, ...red];
  return {
    id: `g${no}-${offset}`,
    no,
    patch: null,
    blue: "A",
    red: "B",
    blueFirst: true,
    blueWon: no % 2 === 0,
    seconds: 1800,
    seats: [blue, red],
    actions: [
      ...[0, 1, 2].flatMap((role) => [
        { pick: false, blue: true, champ: of(role, offset + 3) },
        { pick: false, blue: false, champ: of(role + 2, offset + 3) },
      ]),
      ...all.map((seat, index) => ({ pick: true, blue: index < 5, champ: seat.champ })),
    ],
    early: [null, null],
    drafted: true,
  };
};
const history: Series[] = Array.from({ length: 10 }, (_, index) => ({
  id: `s${index}`,
  date: NOW - (30 - index * 3) * DAY,
  league: 0,
  event: "Test",
  stage: "",
  bestOf: 3,
  games: [makeGame(1, index * 2), makeGame(2, index * 2 + 1)],
}));
const log: Log = {
  champs: Array.from({ length: N }, (_, id) => ({
    id,
    name: id === 0 ? "Vex" : id === 1 ? "Ryze" : `Champion ${id}`,
    key: `Champion${id}`,
    phys: id % 2 ? 0.9 : 0.1,
    weight: 0.2,
  })),
  teams: new Map(),
  players: new Map(ROLE_IDS.flatMap((role) => [[`a${role}`, "Loki"] as const, [`b${role}`, `Enemy ${role}`] as const])),
  leagues: ["Test"],
  series: history,
  elsewhere: [],
};
const us = { id: "A", pids: ROLE_IDS.map((role) => `a${role}`) };
const them = { id: "B", pids: ROLE_IDS.map((role) => `b${role}`) };
const plain = new Forecaster(new Book(log, NOW, 0, history));
const first: DraftGame = {
  no: 1,
  weFirst: true,
  weBlue: true,
  winner: null,
  steps: [30, 31, 32, 33, 34, 35],
};
const legal = rules(N, [], first);
const m = moment(first, legal, us, them, "us");
const ahead = lookAhead(plain, us, them, legal.unburned, 1, 5, [1, 1, 1, 0.6, 0.3], underway(plain, first, us, them));
const base: Table = { f: plain, m, theirs: flip(m), ahead };
const parseTeams = [
  { id: "A", pids: ["a0"] },
  { id: "B", pids: [] },
];

describe("scrim-picks review regressions", () => {
  it("keeps empty-date spreadsheet rows and ignores rows made only of delimiters", () => {
    const result = parseScrims(", Loki, Vex\n, Loki, Ryze, 2\n,,\n,,,\n", log, parseTeams, NOW);

    expect(result.problems).toEqual([]);
    expect(result.picks.map(({ champ, date, games }) => ({ champ, date, games }))).toEqual([
      { champ: 0, date: NOW - DAY, games: 1 },
      { champ: 1, date: NOW - DAY, games: 2 },
    ]);
  });

  it("returns the exact player or champion text that failed parsing", () => {
    const { problems } = parseScrims("Lokki, Vex\nLoki, Rize", log, parseTeams, NOW);

    expect(problems).toMatchObject([
      { why: "player", word: "Lokki" },
      { why: "champion", word: "Rize", guess: "Ryze" },
    ]);
  });

  it("uses matching singular and plural future-date wording", () => {
    expect(futureWarning(1)).toBe("1 line is dated after this match and does not count yet");
    expect(futureWarning(2)).toBe("2 lines are dated after this match and do not count yet");
  });

  it("names the dialog from its heading for assistive technology", () => {
    const desk = { world: { log, us, them, now: NOW } } as Desk;
    const html = renderToStaticMarkup(
      createElement(
        DeskContext.Provider,
        { value: desk },
        createElement(ScrimsDialog, { open: false, close: () => undefined, value: "", save: () => undefined }),
      ),
    );

    expect(html).toContain('aria-labelledby="scrims-heading"');
    expect(html).toContain('<h2 id="scrims-heading">Scrim picks</h2>');
  });

  it("includes practiced champions beyond the initial fourteen global candidates", () => {
    const practices: ScrimPick[] = Array.from({ length: N }, (_, champ) => ({
      pid: us.pids[champ % ROLE_IDS.length],
      role: (champ % ROLE_IDS.length) as Role,
      champ,
      date: NOW - DAY,
      games: 1,
    }));
    const informed = new Forecaster(new Book(log, NOW, 0, history, practices));
    const picks = pickList({ ...base, f: informed }, N);

    expect(picks.length).toBeGreaterThan(14);
  });
});
