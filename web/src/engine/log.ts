/** Draft history: every pro game's teams, players, picks, bans and result, in time order. */

export type Role = 0 | 1 | 2 | 3 | 4;
export const ROLE_IDS: Role[] = [0, 1, 2, 3, 4];

export interface Champ {
  id: number;
  name: string;
  /** Data Dragon file name, for the portrait. */
  key: string;
  /** Physical share of its physical and magic damage, measured in pro games. */
  phys: number;
  /** Typical share of its team's damage, measured in the match data. */
  weight: number;
  /** Riot's classes for it, main one first. */
  classes?: string[];
}

export interface Action {
  pick: boolean;
  blue: boolean;
  champ: number;
}

export interface Seat {
  pid: string;
  champ: number;
}

/** First 14 minutes, one team, one game. Percentages of the jungler's time, or null when the feed has a gap. */
export interface Early {
  top: number | null;
  mid: number | null;
  bot: number | null;
  invade: number | null;
  start: 0 | 1 | 2 | null;
  dragon: number | null;
  grubs: number | null;
  herald: number | null;
  tower: number | null;
  ganks: number[];
  gold15: (number | null)[];
}

export interface Game {
  id: string;
  no: number;
  patch: string | null;
  blue: string;
  red: string;
  blueFirst: boolean;
  blueWon: boolean;
  seconds: number;
  /** [blue, red], each in role order. */
  seats: [Seat[], Seat[]];
  actions: Action[];
  early: [Early | null, Early | null];
}

export interface Series {
  id: string;
  date: number;
  league: number;
  event: string;
  stage: string;
  bestOf: number;
  games: Game[];
}

/** A match from a league the GRID data does not cover. Champions only: no teams, no players, no result. */
export interface Outside {
  date: number;
  /** [blue, red], each in role order; -1 for a champion we do not know. */
  seats: [number[], number[]];
  /** In draft order. */
  bans: number[];
  picks: number[];
}

export interface Log {
  champs: Champ[];
  teams: Map<string, { name: string; short: string }>;
  players: Map<string, string>;
  leagues: string[];
  series: Series[];
  outside?: Outside[];
}

type RawEarly = [
  number | null,
  number | null,
  number | null,
  number | null,
  0 | 1 | 2 | null,
  number | null,
  number | null,
  number | null,
  number | null,
  ...(number | null)[],
];
type RawGame = [
  string,
  number,
  string | null,
  string,
  string,
  0 | 1,
  0 | 1,
  number,
  (string | number)[],
  (string | number)[],
  number[],
  RawEarly | null,
  RawEarly | null,
];

export interface RawLog {
  champs: [string, string, number, number, string?][];
  teams: Record<string, [string, string]>;
  players: Record<string, string>;
  events: [string, string][];
  leagues: string[];
  series: [string, string, number, number, number, RawGame[]][];
  /** Minutes since 1970, then blue, red, bans and picks as one run of champion numbers. */
  outside?: [number, number[]][];
}

const seats = (flat: (string | number)[]): Seat[] =>
  ROLE_IDS.map((r) => ({ pid: String(flat[2 * r]), champ: Number(flat[2 * r + 1]) }));

const early = (e: RawEarly | null): Early | null =>
  e && {
    top: e[0],
    mid: e[1],
    bot: e[2],
    invade: e[3],
    start: e[4],
    dragon: e[5],
    grubs: e[6],
    herald: e[7],
    tower: e[8],
    ganks: e.slice(9, 14).map((v) => v ?? 0),
    gold15: e.slice(14, 19) as (number | null)[],
  };

export function decode(raw: RawLog): Log {
  return {
    champs: raw.champs.map(([name, key, phys, weight, classes], id) => ({
      id,
      name,
      key,
      phys,
      weight,
      classes: classes?.split("/"),
    })),
    teams: new Map(Object.entries(raw.teams).map(([id, [name, short]]) => [id, { name, short }])),
    players: new Map(Object.entries(raw.players)),
    leagues: raw.leagues,
    series: raw.series.map(([id, date, league, ev, bestOf, games]) => ({
      id,
      date: Date.parse(date.replace("Z", ":00Z")),
      league,
      event: raw.events[ev][0],
      stage: raw.events[ev][1],
      bestOf,
      games: games.map((g) => ({
        id: g[0],
        no: g[1],
        patch: g[2],
        blue: g[3],
        red: g[4],
        blueFirst: g[5] === 1,
        blueWon: g[6] === 1,
        seconds: g[7],
        seats: [seats(g[8]), seats(g[9])],
        actions: g[10].map((a) => ({ champ: a >> 2, pick: (a & 2) > 0, blue: (a & 1) > 0 })),
        early: [early(g[11]), early(g[12])],
      })),
    })),
    outside: raw.outside?.map(([minutes, c]) => ({
      date: minutes * 60_000,
      seats: [c.slice(0, 5), c.slice(5, 10)],
      bans: c.slice(10, 20),
      picks: c.slice(20, 30),
    })),
  };
}

export const opponentOf = (s: Series, team: string): string =>
  s.games[0].blue === team ? s.games[0].red : s.games[0].blue;
export const plays = (s: Series, team: string): boolean => s.games[0].blue === team || s.games[0].red === team;
export const sideOf = (g: Game, team: string): 0 | 1 => (g.blue === team ? 0 : 1);
export const won = (g: Game, team: string): boolean => (g.blue === team) === g.blueWon;
