import type { Team } from "./forecast";
import type { Log, Role } from "./log";

export const SCRIM_WEIGHT = 0.5;

export interface ScrimPick {
  pid: string;
  role: Role;
  champ: number;
  /** UTC midnight, in milliseconds. */
  date: number;
  games: number;
}

export interface Problem {
  /** Counted from 1, as a person would. */
  line: number;
  text: string;
  why: "columns" | "date" | "player" | "champion";
  /** The exact player or champion text that could not be read. */
  word?: string;
  /** The closest champion name, if one is close. */
  guess?: string;
}

const DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_LIKE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})$/;
const ALIASES: Record<string, string> = {
  asol: "aurelionsol",
  cass: "cassiopeia",
  cho: "chogath",
  ez: "ezreal",
  gp: "gangplank",
  j4: "jarvaniv",
  k6: "khazix",
  kha: "khazix",
  ksante: "ksante",
  lb: "leblanc",
  lee: "leesin",
  malph: "malphite",
  mf: "missfortune",
  morde: "mordekaiser",
  mundo: "drmundo",
  noc: "nocturne",
  nunu: "nunuwillump",
  ori: "orianna",
  panth: "pantheon",
  raka: "soraka",
  sej: "sejuani",
  tf: "twistedfate",
  tk: "tahmkench",
  trist: "tristana",
  vel: "velkoz",
  xin: "xinzhao",
  ww: "warwick",
  yi: "masteryi",
};

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

function dateAt(value: string): number | undefined {
  if (!DATE.test(value)) return undefined;
  const date = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === value ? date : undefined;
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

/** Players are looked up in the two line-ups on screen. */
export function parseScrims(
  text: string,
  log: Log,
  teams: Team[],
  now: number,
): { picks: ScrimPick[]; problems: Problem[] } {
  const picks: ScrimPick[] = [];
  const problems: Problem[] = [];
  const yesterday = Math.floor(now / DAY) * DAY - DAY;
  const players = new Map<string, { pid: string; role: Role }[]>();
  for (const team of teams)
    team.pids.forEach((pid, role) => {
      const name = log.players.get(pid);
      if (name) {
        const key = normalize(name);
        players.set(key, [...(players.get(key) ?? []), { pid, role: role as Role }]);
      }
    });

  const champs = new Map<string, Set<number>>();
  const addName = (name: string, champ: number) => {
    const key = normalize(name);
    if (key) champs.set(key, (champs.get(key) ?? new Set()).add(champ));
  };
  log.champs.forEach((champ, id) => addName(champ.name, id));
  for (const [alias, name] of Object.entries(ALIASES)) {
    const ids = champs.get(name);
    if (ids) for (const id of ids) addName(alias, id);
  }

  const resolveChampion = (value: string): { champ?: number; guess?: string } => {
    const key = normalize(value);
    const exact = champs.get(key);
    if (exact?.size === 1) return { champ: exact.values().next().value };
    if (exact?.size) return {};
    if (key.length >= 3) {
      const matches = new Set<number>();
      for (const [name, ids] of champs) if (name.startsWith(key)) for (const id of ids) matches.add(id);
      if (matches.size === 1) return { champ: matches.values().next().value };
      if (matches.size > 1) return {};
    }
    const nearest = new Map<number, number>();
    for (const [name, ids] of champs) {
      const d = distance(key, name);
      for (const id of ids) nearest.set(id, Math.min(nearest.get(id) ?? Infinity, d));
    }
    const best = Math.min(...nearest.values());
    const closest = [...nearest].filter(([, d]) => d === best).map(([id]) => id);
    const limit = key.length <= 4 ? 1 : 2;
    return closest.length === 1 && best <= limit ? { guess: log.champs[closest[0]].name } : {};
  };

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const columns = line.split(/[,;\t]/).map((part) => part.trim());
    while (columns.at(-1) === "") columns.pop();
    if (!columns.length) continue;
    const header = columns.some((part) => ["date", "player", "champ", "champion", "games"].includes(normalize(part)));
    if (header) continue;

    if (columns.length >= 3 && columns[0] === "") columns.shift();
    if (DATE_LIKE.test(columns[0]) && !DATE.test(columns[0])) {
      problems.push({ line: index + 1, text: line, why: "date" });
      continue;
    }
    const hasDate = DATE.test(columns[0]);
    if (hasDate && columns.length < 3) {
      problems.push({ line: index + 1, text: line, why: "columns" });
      continue;
    }

    let date = yesterday;
    let playerName: string;
    let champName: string;
    let gamesText: string | undefined;
    if (columns.length === 2) {
      [playerName, champName] = columns;
    } else if (columns.length === 3 && hasDate) {
      const parsed = dateAt(columns[0]);
      if (parsed === undefined) {
        problems.push({ line: index + 1, text: line, why: "date" });
        continue;
      }
      date = parsed;
      [, playerName, champName] = columns;
    } else if (columns.length === 3) {
      [playerName, champName] = columns;
      gamesText = columns[2];
    } else if (columns.length === 4 && hasDate) {
      const parsed = dateAt(columns[0]);
      if (parsed === undefined) {
        problems.push({ line: index + 1, text: line, why: "date" });
        continue;
      }
      date = parsed;
      [, playerName, champName] = columns;
      gamesText = columns[3];
    } else {
      problems.push({ line: index + 1, text: line, why: "columns" });
      continue;
    }

    const games = gamesText === undefined ? 1 : Number(gamesText);
    if (
      !playerName ||
      !champName ||
      columns.some((part) => !part) ||
      (gamesText !== undefined && (!/^\d+$/.test(gamesText) || !Number.isInteger(games) || games < 1 || games > 99))
    ) {
      problems.push({ line: index + 1, text: line, why: "columns" });
      continue;
    }
    const matches = players.get(normalize(playerName));
    if (!matches || matches.length !== 1) {
      problems.push({ line: index + 1, text: line, why: "player", word: playerName });
      continue;
    }
    const champion = resolveChampion(champName);
    if (champion.champ === undefined) {
      problems.push({
        line: index + 1,
        text: line,
        why: "champion",
        word: champName,
        ...(champion.guess ? { guess: champion.guess } : {}),
      });
      continue;
    }
    picks.push({ ...matches[0], champ: champion.champ, date, games });
  }
  return { picks, problems };
}
