/**
 * Everything a coach could have known at a given moment, rebuilt from the draft history.
 *
 * Only series that finished before the moment are read, so replaying an old draft can never leak its result.
 * Older games count for less: each fact fades with its own half-life. Same arithmetic as pipeline/state.py.
 */
import { ROLE_IDS, type Log, type Outside, type Series } from "./log";

const DAY = 86_400_000;
export const HALF_LIFE = {
  own: 45,
  meta: 14,
  metaFast: 6,
  league: 28,
  leagueFast: 10,
  slow: 150,
  order: 60,
  timing: 90,
  form: 60,
};

export const phaseOf = (slot: number): 0 | 1 | 2 => (slot < 3 ? 0 : slot < 6 ? 1 : 2);

const grid = (rows: number, n: number) => Array.from({ length: rows }, () => new Float64Array(n));

function bucket(map: Map<string, Float64Array>, key: string, n: number): Float64Array {
  let v = map.get(key);
  if (!v) map.set(key, (v = new Float64Array(n)));
  return v;
}

export class Book {
  readonly n: number;
  readonly own = new Map<string, Float64Array>();
  readonly slow = new Map<string, Float64Array>();
  readonly played = new Map<string, Float64Array>();
  readonly wins = new Map<string, Float64Array>();
  readonly meta: Float64Array[];
  readonly metaFast: Float64Array[];
  readonly league: Float64Array[];
  readonly leagueFast: Float64Array[];
  readonly fill: Float64Array[];
  readonly presence: Float64Array;
  readonly banned: Float64Array;
  readonly picked: Float64Array;
  readonly pair: Float64Array;
  readonly versus: Float64Array;
  readonly lane: Float64Array[];
  readonly timing: Float64Array;
  readonly timingAll = new Float64Array(3);
  readonly formOver: Float64Array;
  readonly formGames: Float64Array;
  /** Bans a team made, and bans that opponents aimed at it. */
  readonly teamBans = new Map<string, Float64Array>();
  readonly bansAt = new Map<string, Float64Array>();
  readonly teamGames = new Map<string, number>();
  readonly order = grid(10, 5);
  readonly teamOrder = new Map<string, Float64Array>();
  readonly rolePlayers = ROLE_IDS.map(() => new Set<string>());
  readonly elo = new Map<string, number>();
  recentGames = 0;
  slowGames = 0;

  constructor(
    readonly log: Log,
    readonly now: number,
    readonly leagueId: number,
    history: Series[],
  ) {
    const n = (this.n = log.champs.length);
    this.meta = grid(5, n);
    this.metaFast = grid(5, n);
    this.league = grid(5, n);
    this.leagueFast = grid(5, n);
    this.fill = grid(5, n);
    this.presence = new Float64Array(n);
    this.banned = new Float64Array(n);
    this.picked = new Float64Array(n);
    this.pair = new Float64Array(n * n);
    this.versus = new Float64Array(n * n);
    this.lane = grid(5, n * n);
    this.timing = new Float64Array(n * 3);
    this.formOver = new Float64Array(n);
    this.formGames = new Float64Array(n);
    for (const s of history) this.write(s);
    for (const g of log.outside ?? []) if (g.date < now) this.writeOutside(g);
  }

  rating(team: string): number {
    return this.elo.get(team) ?? 1500;
  }

  /** What another league says about champions: what is played, banned and drafted together. Nothing about people. */
  private writeOutside(g: Outside): void {
    const { n } = this;
    const age = Math.max(0, (this.now - g.date) / DAY);
    const f = (halfLife: number) => 0.5 ** (age / halfLife);
    const meta = f(HALF_LIFE.meta),
      fast = f(HALF_LIFE.metaFast),
      slow = f(HALF_LIFE.slow),
      order = f(HALF_LIFE.order),
      timing = f(HALF_LIFE.timing);
    const roleOf = new Map<number, number>();
    for (const side of [0, 1] as const) {
      const mine = g.seats[side],
        theirs = g.seats[1 - side];
      for (const r of ROLE_IDS) {
        const c = mine[r];
        if (c < 0) continue;
        roleOf.set(c, r);
        this.meta[r][c] += meta;
        this.metaFast[r][c] += fast;
        this.fill[r][c] += slow;
        this.picked[c] += slow;
        for (const q of ROLE_IDS) if (q !== r && mine[q] >= 0) this.pair[c * n + mine[q]] += slow;
        for (const e of theirs) if (e >= 0) this.versus[c * n + e] += slow;
        if (theirs[r] >= 0) this.lane[r][c * n + theirs[r]] += slow;
      }
    }
    this.recentGames += meta;
    this.slowGames += slow;
    for (const c of g.bans)
      if (c >= 0) {
        this.presence[c] += meta;
        this.banned[c] += meta;
      }
    g.picks.forEach((c, slot) => {
      if (c < 0) return;
      const ph = phaseOf(slot),
        r = roleOf.get(c);
      this.presence[c] += meta;
      this.timing[c * 3 + ph] += timing;
      this.timingAll[ph] += timing;
      if (r !== undefined) this.order[slot][r] += order;
    });
  }

  private write(s: Series): void {
    const { n } = this;
    const age = Math.max(0, (this.now - s.date) / DAY);
    const f = (halfLife: number) => 0.5 ** (age / halfLife);
    const own = f(HALF_LIFE.own),
      meta = f(HALF_LIFE.meta),
      fast = f(HALF_LIFE.metaFast),
      lg = f(HALF_LIFE.league),
      lgFast = f(HALF_LIFE.leagueFast);
    const slow = f(HALF_LIFE.slow),
      order = f(HALF_LIFE.order),
      timing = f(HALF_LIFE.timing),
      form = f(HALF_LIFE.form);
    const home = s.league === this.leagueId;
    for (const g of s.games) {
      const teams = [g.blue, g.red];
      const roleOf = [new Map<number, number>(), new Map<number, number>()];
      for (const side of [0, 1] as const) {
        const seats = g.seats[side];
        const didWin = (side === 0) === g.blueWon;
        for (const r of ROLE_IDS) {
          const { pid, champ: c } = seats[r];
          roleOf[side].set(c, r);
          bucket(this.own, pid, n)[c] += own;
          bucket(this.slow, pid, n)[c] += slow;
          bucket(this.played, pid, n)[c] += 1;
          if (didWin) bucket(this.wins, pid, n)[c] += 1;
          this.meta[r][c] += meta;
          this.metaFast[r][c] += fast;
          if (home) {
            this.league[r][c] += lg;
            this.leagueFast[r][c] += lgFast;
          }
          this.fill[r][c] += slow;
          this.picked[c] += slow;
          this.rolePlayers[r].add(pid);
          for (const q of ROLE_IDS) if (q !== r) this.pair[c * n + seats[q].champ] += slow;
          for (const q of ROLE_IDS) this.versus[c * n + g.seats[1 - side][q].champ] += slow;
          this.lane[r][c * n + g.seats[1 - side][r].champ] += slow;
        }
      }
      for (const t of teams) this.teamGames.set(t, (this.teamGames.get(t) ?? 0) + own);
      this.recentGames += meta;
      this.slowGames += slow;
      let slot = 0;
      for (const a of g.actions) {
        const side = a.blue ? 0 : 1;
        this.presence[a.champ] += meta;
        if (!a.pick) {
          this.banned[a.champ] += meta;
          bucket(this.teamBans, teams[side], n)[a.champ] += own;
          bucket(this.bansAt, teams[1 - side], n)[a.champ] += own;
          continue;
        }
        const ph = phaseOf(slot);
        this.timing[a.champ * 3 + ph] += timing;
        this.timingAll[ph] += timing;
        const r = roleOf[side].get(a.champ);
        if (r !== undefined && slot < 10) {
          this.order[slot][r] += order;
          bucket(this.teamOrder, teams[side], 50)[slot * 5 + r] += order;
        }
        slot++;
      }
      const eb = this.rating(g.blue),
        er = this.rating(g.red);
      const p = 1 / (1 + 10 ** (-(eb - er + 25) / 400));
      const y = g.blueWon ? 1 : 0;
      for (const side of [0, 1] as const)
        for (const seat of g.seats[side]) {
          this.formOver[seat.champ] += form * (side === 0 ? y - p : p - y);
          this.formGames[seat.champ] += form;
        }
      this.elo.set(g.blue, eb + 28 * (y - p));
      this.elo.set(g.red, er - 28 * (y - p));
    }
  }
}

/** The history that was already public when a series started. */
export function historyBefore(log: Log, seriesId: string): Series[] {
  const i = log.series.findIndex((s) => s.id === seriesId);
  return i < 0 ? log.series : log.series.slice(0, i);
}
