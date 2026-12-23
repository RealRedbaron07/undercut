import { createContext, useContext, useMemo } from "react";
import { Book, historyBefore } from "./engine/book";
import { Forecaster, type Moment, type Team } from "./engine/forecast";
import { type Log, opponentOf, plays, type Role, type Series, sideOf } from "./engine/log";
import type { Table } from "./engine/advice";
import { parseScrims, type ScrimPick } from "./engine/scrims";
import { lineup } from "./engine/scout";
import { chancePlayed, type Score } from "./engine/odds";
import {
  type Ahead,
  type DraftGame,
  fromArchive,
  isDone,
  lookAhead,
  type Rules,
  rules,
  table,
  underway,
  type Who,
} from "./engine/series";

export const CLOUD9 = "47351";
export const LYON = "54198";
export type Tab = "left" | "scout" | "draft" | "sheet" | "drill" | "proof";

export interface State {
  us: string;
  them: string;
  /** Series id to stand just before, or "now" for everything we have. */
  moment: string;
  bestOf: number;
  past: DraftGame[];
  now: DraftGame;
  /** Undercut drafts for the opponent. */
  bot: boolean;
  /** Replayed real moves, and where the forecast had them. */
  calls: Call[];
}

export interface Call {
  no: number;
  step: number;
  champ: number;
  rank: number;
  chance: number;
}

export type Event =
  | { do: "match"; us: string; them: string; moment: string; bestOf: number }
  | { do: "bestOf"; value: number }
  | { do: "order"; weFirst?: boolean; weBlue?: boolean }
  | { do: "lock"; champ: number | null; call?: Call }
  | { do: "plan"; who: Who; champ: number; role: Role }
  | { do: "undo" }
  | { do: "restart" }
  | { do: "load"; past: DraftGame[]; now: DraftGame }
  | { do: "finish"; winner: "us" | "them" }
  | { do: "bot"; on: boolean };

export const blank = (no: number, weFirst: boolean, weBlue: boolean): DraftGame => ({
  no,
  weFirst,
  weBlue,
  steps: [],
  winner: null,
});

export function reduce(s: State, e: Event): State {
  switch (e.do) {
    case "match":
      return {
        ...s,
        us: e.us,
        them: e.them,
        moment: e.moment,
        bestOf: e.bestOf,
        past: [],
        now: blank(1, true, true),
        bot: false,
        calls: [],
      };
    case "bestOf":
      return { ...s, bestOf: e.value, calls: [], past: [], now: blank(1, s.now.weFirst, s.now.weBlue) };
    case "order":
      return s.now.steps.length
        ? s
        : { ...s, now: { ...s.now, weFirst: e.weFirst ?? s.now.weFirst, weBlue: e.weBlue ?? s.now.weBlue } };
    case "lock":
      return isDone(s.now)
        ? s
        : { ...s, now: { ...s.now, steps: [...s.now.steps, e.champ] }, calls: e.call ? [...s.calls, e.call] : s.calls };
    case "plan": {
      // One seat, one champion: if another one was written down for it, that one is open again.
      const kept = Object.entries(s.now.plan?.[e.who] ?? {}).filter(([, role]) => role !== e.role);
      const plan = { ...s.now.plan, [e.who]: { ...Object.fromEntries(kept), [e.champ]: e.role } };
      return { ...s, now: { ...s.now, plan } };
    }
    case "undo":
      if (s.now.winner) return { ...s, now: { ...s.now, winner: null } };
      if (s.now.steps.length)
        return {
          ...s,
          calls: s.calls.filter((c) => c.no < s.now.no || c.step < s.now.steps.length - 1),
          now: { ...s.now, steps: s.now.steps.slice(0, -1), winner: null, seats: undefined },
        };
      if (!s.past.length) return s;
      return { ...s, past: s.past.slice(0, -1), now: { ...s.past.at(-1)!, winner: null } };
    case "restart":
      return { ...s, calls: [], past: [], now: blank(1, true, true) };
    case "load":
      return { ...s, past: e.past, now: e.now, bot: false, calls: [] };
    case "finish": {
      const done = { ...s.now, winner: e.winner };
      const wins = [...s.past, done].filter((g) => g.winner === e.winner).length;
      if (wins > s.bestOf / 2) return { ...s, now: done };
      // Since 2026 the loser chooses; first pick is the more common choice, and one tap changes it.
      return {
        ...s,
        past: [...s.past, done],
        now: blank(s.now.no + 1, e.winner === "them", e.winner === "us" ? s.now.weBlue : !s.now.weBlue),
      };
    }
    case "bot":
      return { ...s, bot: e.on };
  }
}

export interface World {
  log: Log;
  history: Series[];
  /** The instant at which this forecast is standing. */
  now: number;
  /** The real series we are standing in front of, if any. */
  real: Series | null;
  f: Forecaster;
  scrims: ScrimPick[];
  us: Team;
  them: Team;
}

const DAY = 86_400_000;

/** Everything knowable at the chosen moment. Nothing later is ever read. */
export function buildWorld(log: Log, us: string, them: string, moment: string, scrimText = ""): World {
  const real = log.series.find((s) => s.id === moment) ?? null;
  const history = real ? historyBefore(log, real.id) : log.series;
  const last = history.filter((s) => plays(s, them)).at(-1) ?? history.at(-1)!;
  const now = real ? real.date : log.series.at(-1)!.date + DAY;
  const seats = (team: string) => {
    if (real) {
      const g = real.games[0];
      return g.seats[sideOf(g, team)].map((s) => s.pid);
    }
    return lineup(history, team) ?? ["", "", "", "", ""];
  };
  const ourTeam = { id: us, pids: seats(us) },
    theirTeam = { id: them, pids: seats(them) };
  const scrims = parseScrims(scrimText, log, [ourTeam, theirTeam], now).picks;
  const f = new Forecaster(new Book(log, now, real ? real.league : last.league, history, scrims));
  return { log, history, now, real, f, scrims, us: ourTeam, them: theirTeam };
}

/** A real series, stopped just before one of its games: everything earlier is played, nothing later is known. */
export function standBefore(series: Series, us: string, no: number): Pick<State, "past" | "now"> {
  const games = series.games.map((g) => fromArchive(g, us));
  const next = games.find((g) => g.no === no);
  const past = games.filter((g) => g.no < no);
  const order = next ?? past.at(-1);
  return { past, now: blank(no, order?.weFirst ?? true, order?.weBlue ?? true) };
}

export const meetings = (log: Log, a: string, b: string): Series[] =>
  log.series.filter((s) => plays(s, a) && opponentOf(s, a) === b).reverse();

export interface Desk {
  state: State;
  send: (e: Event) => void;
  world: World;
  rules: Rules;
  /** The draft on the board, seen from each side of the table. */
  moments: Record<Who, Moment>;
  /** Paste saved locally by the coach; never sent to the server. */
  scrimText: string;
  saveScrims: (text: string) => void;
  /** This game and the ones after it. */
  ahead: Ahead[];
  go: (t: Tab) => void;
  show: (e: Evidence) => void;
  name: (c: number) => string;
  short: (team: string) => string;
  player: (pid: string) => string;
}

export interface Evidence {
  title: string;
  lines: { series: Series; gameNo?: number; note?: string }[];
}

export const DeskContext = createContext<Desk>(null!);
export const useDesk = () => useContext(DeskContext);

/** The part of the state that decides how the rest of the series looks. */
type SeriesState = Pick<State, "past" | "now" | "bestOf">;

/** Every game with a result, including the one that decided the series. */
export const finished = (s: Pick<State, "past" | "now">): DraftGame[] => (s.now.winner ? [...s.past, s.now] : s.past);

/** Games won so far, before the one being drafted. */
export const scoreOf = (s: Pick<State, "past" | "bestOf">): Score => ({
  bestOf: s.bestOf,
  us: s.past.filter((g) => g.winner === "us").length,
  them: s.past.filter((g) => g.winner === "them").length,
});

/** The rest of the series from here, redone after every ban and pick. */
export function deriveAhead(w: World, s: SeriesState): Ahead[] {
  const { unburned } = rules(w.log.champs.length, s.past);
  const { us, them } = table(s.now, rules(w.log.champs.length, s.past, s.now), w.us, w.them).us;
  return lookAhead(
    w.f,
    w.us,
    w.them,
    unburned,
    s.now.no,
    s.bestOf,
    chancePlayed(w.f, w.us.id, w.them.id, scoreOf(s)),
    underway(w.f, s.now, us, them),
  );
}

/** The current moment, ready for pick advice. */
export function useTable(): Table {
  const { world, moments, ahead } = useDesk();
  return useMemo(
    () => ({
      f: world.f,
      m: moments.us,
      theirs: moments.them,
      ahead,
    }),
    [world, moments, ahead],
  );
}
