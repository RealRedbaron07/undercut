import { describe, expect, it } from "vitest";
import { parseScrims } from "../src/engine/scrims";
import type { Team } from "../src/engine/forecast";
import type { Champ, Log } from "../src/engine/log";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 3);
const champs: Champ[] = ["Vi", "Vex", "Master Yi", "Warwick", "Karma", "Karthus"].map((name, id) => ({
  id,
  name,
  key: name,
  phys: 0.5,
  weight: 0.2,
}));
const log: Log = {
  champs,
  teams: new Map(),
  players: new Map([["loki", "Loki"]]),
  leagues: [],
  series: [],
  elsewhere: [],
};
const teams: Team[] = [
  { id: "ours", pids: ["loki"] },
  { id: "theirs", pids: [] },
];
const parse = (text: string) => parseScrims(text, log, teams, NOW);

describe("scrim paste review cases", () => {
  it("rejects ambiguous non-ISO dates instead of treating them as players", () => {
    expect(parse("01.10.2026, Loki, Vex\n10/1/2026, Loki, Vex, 2").problems.map(({ why }) => why)).toEqual([
      "date",
      "date",
    ]);
  });

  it("treats a date with no champion column as a columns problem", () => {
    expect(parse("2026-10-01, Loki").problems.map(({ why }) => why)).toEqual(["columns"]);
  });

  it("accepts missing trailing cells as omitted game counts", () => {
    const { picks, problems } = parse("Loki, Vex,\n2026-10-01, Loki, Vi,");
    expect(problems).toEqual([]);
    expect(picks.map(({ champ, date, games }) => ({ champ, date, games }))).toEqual([
      { champ: 1, date: NOW - DAY, games: 1 },
      { champ: 0, date: Date.UTC(2026, 9, 1), games: 1 },
    ]);
  });

  it("recognizes short names for Master Yi and Warwick", () => {
    const { picks, problems } = parse("Loki, yi\nLoki, ww");
    expect(problems).toEqual([]);
    expect(picks.map(({ champ }) => log.champs[champ].name)).toEqual(["Master Yi", "Warwick"]);
  });

  it("accepts only whole game counts from 1 to 99", () => {
    expect(parse("Loki, Vex, 2026\nLoki, Vex, 2.5").problems.map(({ why }) => why)).toEqual(["columns", "columns"]);
  });
});
