/**
 * Everything a coach could have known at a given moment, rebuilt from the draft history.
 *
 * Only games that finished before the moment are read, so replaying an old draft can never leak its result.
 * Older games count for less: each fact fades with its own half-life. Same arithmetic as pipeline/state.py.
 */
import model from "../data/model.json";
import { type Drafted, type Kind, type Log, ROLE_IDS, type Series } from "./log";
import { SCRIM_WEIGHT, type ScrimPick } from "./scrims";

const DAY = 86_400_000,
  START = Date.UTC(2025, 0, 1);
const HL = model.half_life;
const popular: Partial<Record<Kind, number>> = model.kinds.popular;
const small: Partial<Record<Kind, number>> = model.kinds.small;

export const phaseOf = (slot: number): 0 | 1 | 2 => (slot < 3 ? 0 : slot < 6 ? 1 : 2);
/** The last two bans of each team come after six picks. */
export const isLate = (slot: number): 0 | 1 => (slot >= 6 ? 1 : 0);

const grid = (rows: number, n: number) => Array.from({ length: rows }, () => new Float64Array(n));

function bucket(map: Map<string, Float64Array>, key: string, n: number): Float64Array {
  let v = map.get(key);
  if (!v) map.set(key, (v = new Float64Array(n)));
  return v;
}

/** What happened to champions in one group of leagues, and in how many recent games. */
export interface Tally {
  games: number;
  /** Picked, or banned before the first pick. */
  wanted: Float64Array;
  earlyBan: Float64Array;
  lateBan: Float64Array;
}
const tally = (n: number): Tally => ({
  games: 0,
  wanted: new Float64Array(n),
  earlyBan: new Float64Array(n),
  lateBan: new Float64Array(n),
});

export class Book {
  readonly n: number;
  /** Days since 2025 began. */
  readonly day: number;

  // Champions, from every league.
  readonly meta: Float64Array[];
  readonly metaFast: Float64Array[];
  readonly home: Float64Array[];
  readonly fill: Float64Array[];
  readonly atHome: Tally;
  readonly everywhere: Tally;
  /** Decayed counts of (role, champion) next to (role, champion): same team, and across teams. See `cell`. */
  readonly together: Float64Array;
  readonly against: Float64Array;
  readonly seated: Float64Array[];
  paired = 0;
  readonly order = grid(10, 5);
  readonly timing: Float64Array;
  readonly timingAll = new Float64Array(3);
  /** Results beyond what the teams' strength promised, and games: everywhere, and in LCK, LPL and internationals. */
  readonly strength: [Float64Array, Float64Array];
  readonly abroad: [Float64Array, Float64Array];

  // Players and teams, from the GRID data alone.
  readonly own = new Map<string, Float64Array>();
  readonly slow = new Map<string, Float64Array>();
  readonly scrims = new Map<string, Float64Array>();
  readonly scrimOwn = new Map<string, Float64Array>();
  readonly scrimSlow = new Map<string, Float64Array>();
  readonly played = new Map<string, Float64Array>();
  readonly wins = new Map<string, Float64Array>();
  readonly lately: [Map<string, Float64Array>, Map<string, Float64Array>] = [new Map(), new Map()];
  readonly rolePlayers = ROLE_IDS.map(() => new Set<string>());
  /** Bans a team made, and bans that opponents aimed at it: [the first three of a draft, the last two]. */
  readonly teamBans = [new Map<string, Float64Array>(), new Map<string, Float64Array>()];
  readonly bansAt = [new Map<string, Float64Array>(), new Map<string, Float64Array>()];
  readonly teamGames = new Map<string, number>();
  readonly teamOrder = new Map<string, Float64Array>();
  readonly elo = new Map<string, number>();
  private readonly repeats = new Map<string, [count: number, day: number]>();

  constructor(
    readonly log: Log,
    readonly now: number,
    readonly leagueId: number,
    history: Series[],
    scrims: ScrimPick[] = [],
  ) {
    const n = (this.n = log.champs.length);
    this.day = (now - START) / DAY;
    this.meta = grid(5, n);
    this.metaFast = grid(5, n);
    this.home = grid(5, n);
    this.fill = grid(5, n);
    this.seated = grid(5, n);
    this.atHome = tally(n);
    this.everywhere = tally(n);
    this.together = new Float64Array(25 * n * n);
    this.against = new Float64Array(25 * n * n);
    this.timing = new Float64Array(n * 3);
    this.strength = [new Float64Array(n), new Float64Array(n)];
    this.abroad = [new Float64Array(n), new Float64Array(n)];
    for (const s of history) this.write(s);
    for (const g of log.elsewhere) {
      if (g.day >= this.day - model.spacing) break;
      this.learn(g);
    }
    for (const pick of scrims) {
      if (pick.date > now) continue;
      const day = (pick.date - START) / DAY;
      const key = `${pick.pid}/${pick.role}`;
      bucket(this.scrims, key, n)[pick.champ] += pick.games;
      bucket(this.scrimOwn, key, n)[pick.champ] += SCRIM_WEIGHT * pick.games * this.fade(day, HL.own);
      bucket(this.scrimSlow, key, n)[pick.champ] += SCRIM_WEIGHT * pick.games * this.fade(day, HL.slow);
    }
  }

  rating(team: string): number {
    return this.elo.get(team) ?? 1500;
  }

  /** Where `together` and `against` keep champion `a` in role `r` next to champion `b` in role `q`. */
  cell(r: number, a: number, q: number, b: number): number {
    return ((r * 5 + q) * this.n + b) * this.n + a;
  }

  private fade(day: number, halfLife: number): number {
    return 2 ** ((day - this.day) / halfLife);
  }

  /** What one game says about champions, whoever played it. */
  private learn(g: Drafted): void {
    const { n } = this;
    const at = (halfLife: number) => this.fade(g.day, halfLife);
    const little = small[g.kind] ?? 1,
      much = popular[g.kind] ?? 1;
    const meta = at(HL.meta),
      fast = at(HL.meta_fast),
      home = at(HL.home),
      pairs = at(HL.pairs),
      slow = at(HL.slow),
      results = at(HL.results),
      order = at(HL.order) * little,
      timing = at(HL.timing) * little;
    const ours = g.home === this.leagueId;
    const scopes: [Tally, number][] = ours
      ? [
          [this.atHome, meta],
          [this.everywhere, meta * little],
        ]
      : [[this.everywhere, meta * little]];
    this.paired += pairs;
    for (let i = 0; i < 10; i++) {
      const c = g.seats[i];
      if (c < 0) continue;
      const r = i % 5,
        blue = i < 5,
        over = blue ? g.over : -g.over;
      this.meta[r][c] += meta * much * g.fresh[i];
      this.metaFast[r][c] += fast * much * g.fresh[i];
      if (ours) this.home[r][c] += home;
      this.fill[r][c] += slow * little;
      this.seated[r][c] += pairs;
      this.strength[0][c] += slow * over;
      this.strength[1][c] += slow;
      if (g.kind === "top") {
        this.abroad[0][c] += results * over;
        this.abroad[1][c] += results;
      }
      for (const [t, w] of scopes) t.wanted[c] += w;
      for (let j = 0; j < 10; j++) {
        const x = g.seats[j];
        if (x < 0 || i === j) continue;
        const table = j < 5 === blue ? this.together : this.against;
        table[((r * 5 + (j % 5)) * n + x) * n + c] += pairs;
      }
    }
    for (const [t, w] of scopes) {
      t.games += w;
      for (const c of g.earlyBans)
        if (c >= 0) {
          t.wanted[c] += w;
          t.earlyBan[c] += w;
        }
      for (const c of g.lateBans) if (c >= 0) t.lateBan[c] += w;
    }
    g.picks.forEach((c, slot) => {
      const ph = phaseOf(slot);
      this.timing[c * 3 + ph] += timing;
      this.timingAll[ph] += timing;
      const seat = g.seats.indexOf(c);
      if (seat >= 0) this.order[slot][seat % 5] += order;
    });
  }

  /** How much the next pick of a champion by the same player still says about the champion. */
  private freshness(day: number, pid: string, champ: number): number {
    const key = `${pid}/${champ}`;
    const [seen, last] = this.repeats.get(key) ?? [0, day];
    const count = seen * 2 ** ((last - day) / HL.meta);
    this.repeats.set(key, [count + 1, day]);
    return 1 / (1 + count);
  }

  /** Add a finished series: its champions, and what it says about the players and teams in it. */
  private write(s: Series): void {
    const { n } = this;
    const day = (s.date - START) / DAY;
    const own = this.fade(day, HL.own),
      slow = this.fade(day, HL.slow),
      results = this.fade(day, HL.results),
      order = this.fade(day, HL.order);
    for (const g of s.games) {
      const teams = [g.blue, g.red];
      const eb = this.rating(g.blue),
        er = this.rating(g.red);
      const over = (g.blueWon ? 1 : 0) - 1 / (1 + 10 ** (-(eb - er + 25) / 400));
      const bans = g.actions.filter((a) => !a.pick),
        picks = g.drafted ? g.actions.filter((a) => a.pick) : [];
      const seats = g.seats.flat();
      this.learn({
        day,
        home: s.league,
        kind: model.kinds.ours[s.league] as Kind,
        seats: seats.map((x) => x.champ),
        fresh: seats.map((x) => this.freshness(day, x.pid, x.champ)),
        earlyBans: bans.slice(0, 6).map((a) => a.champ),
        lateBans: bans.slice(6).map((a) => a.champ),
        picks: picks.map((a) => a.champ),
        over,
      });
      seats.forEach(({ pid, champ: c }, i) => {
        const won = i < 5 === g.blueWon;
        bucket(this.own, pid, n)[c] += own;
        bucket(this.slow, pid, n)[c] += slow;
        bucket(this.played, pid, n)[c] += 1;
        bucket(this.lately[1], pid, n)[c] += results;
        if (won) {
          bucket(this.wins, pid, n)[c] += 1;
          bucket(this.lately[0], pid, n)[c] += results;
        }
        this.rolePlayers[i % 5].add(pid);
      });
      bans.forEach((a, k) => {
        const late = k < 6 ? 0 : 1;
        bucket(this.teamBans[late], teams[a.blue ? 0 : 1], n)[a.champ] += own;
        bucket(this.bansAt[late], teams[a.blue ? 1 : 0], n)[a.champ] += own;
      });
      for (const t of teams) this.teamGames.set(t, (this.teamGames.get(t) ?? 0) + own);
      picks.slice(0, 10).forEach((a, slot) => {
        const side = a.blue ? 0 : 1;
        const r = g.seats[side].findIndex((x) => x.champ === a.champ);
        if (r >= 0) bucket(this.teamOrder, teams[side], 50)[slot * 5 + r] += order;
      });
      this.elo.set(g.blue, eb + 28 * over);
      this.elo.set(g.red, er - 28 * over);
    }
  }
}

/** The history that was already public when a series started. */
export function historyBefore(log: Log, seriesId: string): Series[] {
  const i = log.series.findIndex((s) => s.id === seriesId);
  return i < 0 ? log.series : log.series.slice(0, i);
}
