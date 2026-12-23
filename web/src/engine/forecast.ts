/**
 * Forecast what a team drafts next. Port of pipeline/forecast.py; tests/parity.test.ts holds the two together.
 *
 * Every forecast is a softmax over a sum of named clues, which is what lets the app say why.
 */
import model from "../data/model.json";
import { type Book, phaseOf } from "./book";
import { ROLE_IDS, type Role } from "./log";

export type LiveClue = keyof (typeof model.what_live)[0][0];
type Vec = Float64Array;
type Mask = Uint8Array;

/** Pick order, seen from the team with first pick (F) and the other one (S). */
const PICKS = "FSSFFSSFFS";
/** Phases of the picks a team still has to make, for example [0, 1, 1, 2, 2] for the first team at the start. */
export const picksLeft = (first: boolean, slot: number) =>
  [...PICKS].flatMap((t, k) => (k >= slot && (t === "F") === first ? [phaseOf(k)] : []));

const LIVE = Object.keys(model.what_live[0][0]) as LiveClue[];
const lateIn = (game: number) => (game >= model.late_from ? 1 : 0);

/**
 * What teams look at changes as options run out. Within a draft, popularity counts most for the first three picks and
 * fit with the team most for the last four. From Game 3 the obvious champions are burned and popularity fades for good.
 */
export const liveWeights = (game: number, slot: number): Record<LiveClue, number> =>
  model.what_live[lateIn(game)][phaseOf(slot)];
export const preWeights = (game: number) => model.what_pre[lateIn(game)];

const sum = (v: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i];
  return s;
};
const share = (v: Vec): Vec => {
  const s = sum(v) + 1e-9;
  return v.map((x) => x / s);
};
/** Share of the *remaining* pool: the step that keeps a report fresh while Fearless eats champions. */
const renorm = (v: Vec, open: Mask): Vec => {
  let s = 1e-9;
  for (let i = 0; i < v.length; i++) if (open[i]) s += v[i];
  return v.map((x, i) => (open[i] ? x / s : 0));
};

export function softmax(u: Vec, mask: Mask): Vec {
  let top = -Infinity;
  for (let i = 0; i < u.length; i++) if (mask[i] && u[i] > top) top = u[i];
  const p = new Float64Array(u.length);
  if (top === -Infinity) return p;
  let s = 1e-12;
  for (let i = 0; i < u.length; i++) if (mask[i]) s += p[i] = Math.exp(u[i] - top);
  for (let i = 0; i < u.length; i++) p[i] /= s;
  return p;
}

export interface Habit {
  /** 45-day share of this player's games per champion. */
  own: Vec;
  played: Vec;
  wins: Vec;
  recent: number;
  /** What players with a similar pool use. */
  alike: Vec;
}

export interface Team {
  id: string;
  /** Player ids in role order. */
  pids: string[];
}

/** One moment in a draft, seen from the team about to act. */
export interface Moment {
  us: Team;
  them: Team;
  open: Mask;
  rebanned: Mask;
  /** Game number in the series. */
  game: number;
  slot: number;
  /** Does the team about to act have first pick? */
  first: boolean;
  ours: number[];
  theirs: number[];
}

export class Forecaster {
  readonly n: number;
  readonly meta: Vec[];
  readonly metaFast: Vec[];
  readonly league: Vec[];
  readonly leagueFast: Vec[];
  readonly presence: Vec;
  readonly banRate: Vec;
  readonly fillShare: Vec[];
  readonly form: Vec;
  readonly phys: Vec;
  readonly weight: Vec;
  private readonly timing: Vec;
  private readonly habits = new Map<string, Habit>();
  private readonly similar: { users: Vec[]; norm: Vec }[] = [];

  constructor(readonly book: Book) {
    const { log, n } = book;
    this.n = n;
    this.meta = book.meta.map(share);
    this.metaFast = book.metaFast.map(share);
    this.league = book.league.map(share);
    this.leagueFast = book.leagueFast.map(share);
    const games = Math.max(book.recentGames + 1e-9, 1);
    this.presence = book.presence.map((v) => Math.min(1, v / games));
    this.banRate = book.banned.map((v) => Math.min(1, v / games));
    this.fillShare = book.fill.map((row) =>
      row.map((v, c) => (v + 1e-6) / (ROLE_IDS.reduce<number>((s, r) => s + book.fill[r][c], 0) + 5e-6)),
    );
    this.form = book.formOver.map((v, c) => v / (book.formGames[c] + 20));
    this.phys = Float64Array.from(log.champs, (c) => c.phys);
    this.weight = Float64Array.from(log.champs, (c) => c.weight);
    const all = share(book.timingAll);
    this.timing = new Float64Array(n * 3);
    for (let c = 0; c < n; c++) {
      const seen = book.timing[c * 3] + book.timing[c * 3 + 1] + book.timing[c * 3 + 2];
      for (let ph = 0; ph < 3; ph++)
        this.timing[c * 3 + ph] = Math.log(
          (book.timing[c * 3 + ph] + 4 * all[ph]) / (seen + 4) / (all[ph] + 1e-9) + 1e-9,
        );
    }
    for (const r of ROLE_IDS) {
      const users: Vec[] = [];
      const norm = new Float64Array(n);
      for (const pid of book.rolePlayers[r]) {
        const v = book.slow.get(pid)!;
        const s = sum(v) + 3;
        const u = v.map((x) => x / s);
        users.push(u);
        for (let c = 0; c < n; c++) norm[c] += u[c] * u[c];
      }
      for (let c = 0; c < n; c++) norm[c] = Math.sqrt(norm[c]) + 1e-9;
      this.similar.push({ users, norm });
    }
  }

  habit(pid: string, r: Role): Habit {
    const key = pid + r;
    const known = this.habits.get(key);
    if (known) return known;
    const { n, book } = this;
    const none = new Float64Array(n);
    const own = book.own.get(pid) ?? none,
      slow = book.slow.get(pid) ?? none;
    const recent = sum(own),
      total = sum(slow) + 1;
    const taste = slow.map((v) => v / total);
    const { users, norm } = this.similar[r];
    const alike = new Float64Array(n);
    for (const u of users) {
      let like = 0;
      for (let c = 0; c < n; c++) if (taste[c]) like += (taste[c] / norm[c]) * u[c];
      if (like) for (let c = 0; c < n; c++) alike[c] += like * u[c];
    }
    let self: number;
    for (let c = 0; c < n; c++) {
      self = 0;
      if (taste[c]) for (const u of users) self += u[c] * u[c];
      alike[c] = Math.max(0, alike[c] / norm[c] - (taste[c] * self) / (norm[c] * norm[c]));
    }
    const h: Habit = {
      own: own.map((v) => v / (recent + 1)),
      played: book.played.get(pid) ?? none,
      wins: book.wins.get(pid) ?? none,
      recent,
      alike: share(alike),
    };
    this.habits.set(key, h);
    return h;
  }

  /** log(seen together / expected by chance), pulled towards 0 when games are few. */
  private lift(joint: Vec, a: number, b: number): number {
    const g = this.book.slowGames + 1e-9;
    const k = 6 / g;
    const expect = (this.book.picked[a] / g) * (this.book.picked[b] / g) * 0.5;
    return Math.log((joint[a * this.n + b] / g + k) / (expect + k));
  }
  synergy(a: number, b: number): number {
    return this.lift(this.book.pair, a, b);
  }
  versus(a: number, b: number): number {
    return this.lift(this.book.versus, a, b);
  }
  private laneTotals: { per: Vec; all: number }[] = [];
  laneAnswer(r: Role, c: number, enemy: number): number {
    const lane = this.book.lane[r],
      { n } = this;
    const t = (this.laneTotals[r] ??= (() => {
      const per = new Float64Array(n);
      for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) per[a] += lane[a * n + b];
      return { per, all: sum(per) + 1e-9 };
    })());
    return Math.log((lane[c * n + enemy] + 1.5) / ((t.per[c] * t.per[enemy]) / t.all + 1.5));
  }

  /** Bans that opponents aimed at a team, per champion, and the recent games they come from. */
  private aimedAt(team: string): { bans: Vec; games: number } {
    return { bans: this.book.bansAt.get(team) ?? new Float64Array(this.n), games: this.book.teamGames.get(team) ?? 0 };
  }
  /**
   * How often opponents ban each champion against this team, for champions this player has shown on stage. A pick that
   * is always banned never shows up in a player's record: the bans are the only trace it leaves.
   */
  targeted(team: string, pid: string): Vec {
    const { bans, games } = this.aimedAt(team);
    const slow = this.book.slow.get(pid);
    return bans.map((v, c) => (slow && slow[c] > 0.3 ? v / (games + 2) : 0));
  }

  /** Champions that make sense: somebody has played it in this role, or this player has. */
  legal(pid: string, r: Role, open: Mask): Mask {
    const { played } = this.habit(pid, r);
    const fill = this.book.fill[r];
    return open.map((o, c) => (o && (fill[c] > 0.05 || played[c] > 0) ? 1 : 0));
  }

  /** The remaining pool: this player's habits blended with what the role plays right now. */
  pool(pid: string, r: Role, open: Mask): Vec {
    const h = this.habit(pid, r),
      m = model.mix;
    const own = renorm(h.own, open),
      meta = renorm(this.meta[r], open),
      league = renorm(this.league[r], open),
      alike = renorm(h.alike, open);
    return own.map((v, c) => m.own * v + m.meta * meta[c] + m.league * league[c] + m.alike * alike[c]);
  }

  /** Before a game starts: what this player is likely to end up on, given the champions already burned. */
  before(pid: string, r: Role, open: Mask, rebanned: Mask, game: number): Vec {
    const w = preWeights(game);
    const pool = this.pool(pid, r, open),
      hot = renorm(this.metaFast[r], open),
      hotLeague = renorm(this.leagueFast[r], open);
    const { played } = this.habit(pid, r);
    const u = pool.map(
      (v, c) =>
        w.pool * Math.log(v + 0.002) +
        w.hot * Math.log(hot[c] + 0.002) +
        w.hot_league * Math.log(hotLeague[c] + 0.002) +
        w.contested * Math.log(this.presence[c] + 0.02) +
        (played[c] === 0 ? w.never : 0) +
        (rebanned[c] ? w.rebanned : 0),
    );
    return softmax(u, this.legal(pid, r, open));
  }

  /** > 0 when the draft already has too much physical damage, so magic is welcome. */
  damageLean(picks: number[]): number {
    return picks.reduce((s, c) => s + this.weight[c] * (this.phys[c] - 0.55), 0);
  }
  physicalShare(picks: number[]): number {
    const w = picks.reduce((s, c) => s + this.weight[c], 0);
    return w ? picks.reduce((s, c) => s + this.weight[c] * this.phys[c], 0) / w : 0.55;
  }

  /** The clues behind a live forecast for one role, one array per clue. */
  clues(m: Moment, r: Role, laner: number | null): Record<LiveClue, Vec> {
    const pid = m.us.pids[r];
    const hot = renorm(this.metaFast[r], m.open);
    const lean = this.damageLean(m.ours);
    const over = (list: number[], f: (a: number, b: number) => number) =>
      Float64Array.from({ length: this.n }, (_, c) =>
        list.length ? list.reduce((s, x) => s + f.call(this, c, x), 0) / list.length : 0,
      );
    const ph = phaseOf(m.slot);
    return {
      pool: this.pool(pid, r, m.open).map((v) => Math.log(v + 0.002)),
      hot: hot.map((v) => Math.log(v + 0.002)),
      contested: this.presence.map((v) => Math.log(v + 0.02)),
      rebanned: Float64Array.from(m.rebanned),
      synergy: over(m.ours, this.synergy),
      versus: over(m.theirs, this.versus),
      timing: Float64Array.from({ length: this.n }, (_, c) => this.timing[c * 3 + ph]),
      lane: Float64Array.from({ length: this.n }, (_, c) => (laner === null ? 0 : this.laneAnswer(r, c, laner))),
      balance: this.phys.map((p, c) => -lean * (p - 0.55) * this.weight[c] * 100),
      targeted: this.targeted(m.us.id, pid),
    };
  }

  live(m: Moment, r: Role, enemyRoles: number[][]): { p: Vec; clues: Record<LiveClue, Vec> } {
    const clues = this.clues(m, r, likelyLaner(enemyRoles, m.theirs, r));
    const u = new Float64Array(this.n),
      weights = liveWeights(m.game, m.slot);
    for (const k of LIVE) {
      const w = weights[k],
        x = clues[k];
      for (let c = 0; c < this.n; c++) u[c] += w * x[c];
    }
    return { p: softmax(u, this.legal(m.us.pids[r], r, m.open)), clues };
  }

  /** P(champion i plays role r) from the champions and players alone, so flex picks stay ambiguous like on stage. */
  roles(picks: number[], team: Team): number[][] {
    if (!picks.length) return [];
    const w = picks.map((c) =>
      ROLE_IDS.map((r) => this.fillShare[r][c] + 0.6 * this.habit(team.pids[r], r).own[c] + 1e-4),
    );
    const post = picks.map(() => [0, 0, 0, 0, 0]);
    const used = [false, false, false, false, false],
      at: number[] = [];
    let total = 0;
    const walk = (i: number, p: number) => {
      if (i === picks.length) {
        total += p;
        at.forEach((r, k) => (post[k][r] += p));
        return;
      }
      for (const r of ROLE_IDS) {
        if (used[r]) continue;
        used[r] = true;
        at[i] = r;
        walk(i + 1, p * w[i][r]);
        used[r] = false;
      }
    };
    walk(0, 1);
    return post.map((row) => row.map((v) => v / total));
  }

  /** The next pick: which role, which champion, and the clues behind it. */
  next(m: Moment): Next {
    const mine = this.roles(m.ours, m.us),
      enemy = this.roles(m.theirs, m.them);
    const openRole = ROLE_IDS.map((r) => Math.min(1, Math.max(0, 1 - mine.reduce((s, row) => s + row[r], 0))));
    const by = ROLE_IDS.map((r) => this.live(m, r, enemy));
    const slot = Math.min(m.slot, 9);
    const prior = share(this.book.order[slot].map((v) => v + 0.5));
    const habit = this.book.teamOrder.get(m.us.id)?.slice(slot * 5, slot * 5 + 5) ?? new Float64Array(5);
    const seen = sum(habit);
    const w = model.who;
    const u = Float64Array.from(
      ROLE_IDS,
      (r) =>
        w.order * Math.log(prior[r] + 0.01) +
        w.order_team * Math.log((habit[r] + 3 * prior[r]) / (seen + 3) + 0.01) +
        w.answer * enemy.reduce((s, row) => s + row[r], 0) +
        w.quality * Math.log(Math.max(...by[r].p) + 1e-3),
    );
    const q = softmax(
      u,
      Uint8Array.from(openRole, (v) => (v > 0.02 ? 1 : 0)),
    ).map((v, r) => v * openRole[r]);
    const role = share(q);
    const p = new Float64Array(this.n);
    for (const r of ROLE_IDS) for (let c = 0; c < this.n; c++) p[c] += role[r] * by[r].p[c];
    return { p, role: Array.from(role), openRole, by };
  }

  /** What one role ends up on, averaged over the picks the team still has to make: early picks look for other things. */
  eventually(m: Moment, r: Role, enemyRoles: number[][]): Vec {
    const left = picksLeft(m.first, m.slot);
    if (!left.length) left.push(2);
    const out = new Float64Array(this.n);
    for (const phase of new Set(left)) {
      const { p } = this.live({ ...m, slot: 3 * phase }, r, enemyRoles);
      const share = left.filter((v) => v === phase).length / left.length;
      for (let c = 0; c < this.n; c++) out[c] += share * p[c];
    }
    return out;
  }

  /** Chance the team wants each champion at some point in this draft if nobody interferes. */
  wish(m: Moment): Vec {
    const mine = this.roles(m.ours, m.us),
      enemy = this.roles(m.theirs, m.them);
    const miss = new Float64Array(this.n).fill(1);
    for (const r of ROLE_IDS) {
      const isOpen = Math.min(1, Math.max(0, 1 - mine.reduce((s, row) => s + row[r], 0)));
      if (isOpen < 0.02) continue;
      const p = this.eventually(m, r, enemy);
      for (let c = 0; c < this.n; c++) miss[c] *= 1 - isOpen * p[c];
    }
    return miss.map((v) => 1 - v);
  }

  /** Which champion a team bans next. `m` is seen from the banning team. */
  ban(m: Moment, bannedBefore: Mask, secondPhase: boolean): Vec {
    const theirs = this.wish(flip(m)),
      mine = this.wish(m);
    const w = secondPhase ? model.ban2 : model.ban1;
    const habit = this.book.teamBans.get(m.us.id) ?? new Float64Array(this.n);
    const seen = sum(habit),
      hab = renorm(habit, m.open);
    const { bans, games } = this.aimedAt(m.them.id);
    const u = theirs.map(
      (v, c) =>
        w.their_pick * Math.log(v + 0.003) +
        w.ban_meta * Math.log(this.banRate[c] + 0.01) +
        w.ban_habit * Math.log(hab[c] * (seen / (seen + 10)) + 0.003) +
        (bannedBefore[c] ? w.ban_repeat : 0) +
        w.own_pick * Math.log(mine[c] + 0.003) +
        w.contested * Math.log(this.presence[c] + 0.02) +
        w.form * this.form[c] * 10 +
        w.aimed * Math.log((bans[c] + 4 * this.banRate[c]) / (games + 4) + 0.01),
    );
    return softmax(u, m.open);
  }
}

export interface Next {
  p: Vec;
  role: number[];
  openRole: number[];
  by: { p: Vec; clues: Record<LiveClue, Vec> }[];
}

/** The same moment, seen from the other team. */
export const flip = (m: Moment): Moment => ({
  ...m,
  us: m.them,
  them: m.us,
  first: !m.first,
  ours: m.theirs,
  theirs: m.ours,
});

/** The enemy champion we are more than 50% sure is this role's opponent. */
export function likelyLaner(roles: number[][], picks: number[], r: Role): number | null {
  let best = -1,
    p = 0.5;
  roles.forEach((row, i) => {
    if (row[r] > p) {
      p = row[r];
      best = i;
    }
  });
  return best < 0 ? null : picks[best];
}

/** Raw wish -> how often it really happened in 2025 when the other side left the champion open all draft. */
export function ifLeftOpen(p: number): number {
  const [a, b, c, peak] = model.open_curve;
  const q = Math.min(0.999, Math.max(0.001, p));
  const x = Math.min(Math.log(q / (1 - q)), peak);
  return 1 / (1 + Math.exp(-(a + b * x + c * x * x)));
}

export const topOf = (p: ArrayLike<number>, k: number): number[] =>
  Array.from(p, (_, i) => i)
    .filter((i) => p[i] > 0)
    .sort((a, b) => p[b] - p[a])
    .slice(0, k);
