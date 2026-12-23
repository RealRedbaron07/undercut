/** Draft history: every pro game's teams, players, picks, bans and result, in time order. */
import model from "../data/model.json";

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
  /** False for a few games whose feed lists the picks by seat: we know who played what, but not in which order. */
  drafted: boolean;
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

export type Kind = "top" | "west" | "major" | "low";

/** One game, reduced to what it says about champions. Our games and those from elsewhere come in the same shape. */
export interface Drafted {
  /** Days since 2025 began. */
  day: number;
  /** One of our leagues, or -1. */
  home: number;
  kind: Kind;
  /** Champion per role, blue then red; -1 where unknown. */
  seats: number[];
  /** Same order: 1, or less when the same player keeps repeating the champion. */
  fresh: number[];
  /** The first three of each team, before a single champion is on the board. */
  earlyBans: number[];
  /** The last two, often there to close a counterpick: not a sign of the meta. */
  lateBans: number[];
  /** In draft order; empty where only the seats were recorded. */
  picks: number[];
  /** Blue's result minus what the team ratings promised. */
  over: number;
}

export interface Log {
  champs: Champ[];
  teams: Map<string, { name: string; short: string }>;
  players: Map<string, string>;
  leagues: string[];
  series: Series[];
  /** Matches from other leagues, in time order. No teams, no players: only what they say about champions. */
  elsewhere: Drafted[];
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
  0 | 1,
];

export interface RawLog {
  champs: [string, string, number, number, string?][];
  teams: Record<string, [string, string]>;
  players: Record<string, string>;
  events: [string, string][];
  leagues: string[];
  series: [string, string, number, number, number, RawGame[]][];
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

const MATCH_BYTES = 35;

/** Reads elsewhere.bin, written by pack() in pipeline/export.py. A site without that file simply has none. */
export function decodeElsewhere(file: ArrayBuffer | null): Drafted[] {
  if (!file || file.byteLength % MATCH_BYTES) return [];
  const view = new DataView(file),
    bytes = new Uint8Array(file);
  const { step, kinds } = model;
  return Array.from({ length: file.byteLength / MATCH_BYTES }, (_, i) => {
    const at = i * MATCH_BYTES;
    const champs = (from: number, to: number) =>
      Array.from(bytes.subarray(at + from, at + to), (c) => (c === 255 ? -1 : c));
    const pairs = (from: number) => [...bytes.subarray(at + from, at + from + 5)].flatMap((b) => [b >> 4, b & 15]);
    const seats = champs(5, 15),
      order = pairs(30),
      home = bytes[at + 3];
    return {
      day: view.getUint16(at, true) / step.day,
      kind: kinds.elsewhere[bytes[at + 2]] as Kind,
      home: home === 255 ? -1 : home,
      over: view.getInt8(at + 4) / step.over,
      seats,
      fresh: pairs(15).map((v) => v / step.fresh),
      earlyBans: champs(20, 26),
      lateBans: champs(26, 30),
      picks: order[0] === 15 ? [] : order.map((k) => seats[k]),
    };
  });
}

export function decode(raw: RawLog, elsewhere: Drafted[] = []): Log {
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
        drafted: g[13] === 1,
      })),
    })),
    elsewhere,
  };
}

export const opponentOf = (s: Series, team: string): string =>
  s.games[0].blue === team ? s.games[0].red : s.games[0].blue;
export const plays = (s: Series, team: string): boolean => s.games[0].blue === team || s.games[0].red === team;
export const sideOf = (g: Game, team: string): 0 | 1 => (g.blue === team ? 0 : 1);
export const won = (g: Game, team: string): boolean => (g.blue === team) === g.blueWon;
