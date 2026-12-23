/**
 * Forecast what a team drafts next. Port of pipeline/forecast.py; tests/parity.test.ts holds the two together.
 *
 * Every forecast is a softmax over a sum of named clues, which is what lets the app say why.
 */
import model from "../data/model.json";
import { type Book, isLate, phaseOf, type Tally } from "./book";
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
 * the lane most in the middle. From Game 3 the obvious champions are burned and popularity fades for good.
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
  /** Scrim games recorded for this player, not stage appearances. */
  scrims: Vec;
  played: Vec;
  wins: Vec;
  recent: number;
  /** What players with a similar pool use. */
  alike: Vec;
  /** His recent results on each champion: 0 is even or unknown, 0.5 would be winning everything. */
  winning: Vec;
}

/** Which role a champion is meant for, where somebody at the table knows better than the numbers. */
export type Plan = Partial<Record<number, Role>>;

export interface Team {
  id: string;
  /** Player ids in role order. */
  pids: string[];
  plan?: Plan;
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

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const add = (to: Vec, v: Vec, k = 1) => {
  for (let i = 0; i < to.length; i++) to[i] += k * v[i];
};

export class Forecaster {
  readonly n: number;
  readonly meta: Vec[];
  readonly metaFast: Vec[];
  readonly home: Vec[];
  /** Share of recent games in this league in which a champion was picked, or banned before the first pick. */
  readonly contested: Vec;
  /** Where a champion is played: the share of its own games that each role has. */
  readonly fillShare: Vec[];
  /** What a role plays: the share of its recent picks, in every league, that went to each champion. */
  readonly roleShare: Vec[];
  /** Wins per game beyond what the teams' strength promised: in every league, and among the best. */
  readonly strength: Vec;
  readonly abroad: Vec;
  readonly phys: Vec;
  readonly weight: Vec;
  private readonly banRate: [Vec, Vec];
  private readonly worldBan: Vec;
  private readonly timing: Vec;
  private readonly habits = new Map<string, Habit>();
  private readonly pulls = new Map<number, Vec>();
  private readonly seatings = new Map<string, number[][]>();
  private readonly similar: { users: Vec[]; norm: Vec }[] = [];

  constructor(readonly book: Book) {
    const { log, n } = book;
    this.n = n;
    this.meta = book.meta.map(share);
    this.metaFast = book.metaFast.map(share);
    this.home = book.home.map(share);
    this.contested = this.rate("wanted");
    this.banRate = [this.rate("earlyBan"), this.rate("lateBan")];
    this.worldBan = book.everywhere.earlyBan.map((v) => Math.min(1, v / (book.everywhere.games + 1e-9)));
    this.roleShare = book.fill.map(share);
    this.fillShare = book.fill.map((row) =>
      row.map((v, c) => (v + 1e-6) / (ROLE_IDS.reduce<number>((s, r) => s + book.fill[r][c], 0) + 5e-6)),
    );
    // 20 games of doubt keep a lucky week from looking like strength.
    const beyond = ([over, games]: [Vec, Vec]) => over.map((v, c) => v / (games[c] + 20));
    this.strength = beyond(book.strength);
    this.abroad = beyond(book.abroad);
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

  /** Share of recent games at home in which something happened to a champion; the world fills in for a quiet league. */
  private rate(what: Exclude<keyof Tally, "games">): Vec {
    const { atHome, everywhere } = this.book;
    return atHome[what].map((v, c) =>
      Math.min(1, (v + (2 * everywhere[what][c]) / (everywhere.games + 1e-9)) / (atHome.games + 2)),
    );
  }

  habit(pid: string, r: Role): Habit {
    const key = pid + r;
    const known = this.habits.get(key);
    if (known) return known;
    const { n, book } = this;
    const none = new Float64Array(n);
    const own = book.own.get(pid) ?? none,
      scrimKey = `${pid}/${r}`,
      scrimOwn = book.scrimOwn.get(scrimKey),
      personalOwn = scrimOwn ? own.map((v, c) => v + scrimOwn[c]) : own,
      slow = book.slow.get(pid) ?? none,
      scrimSlow = book.scrimSlow.get(scrimKey),
      personalSlow = scrimSlow ? slow.map((v, c) => v + scrimSlow[c]) : slow,
      [won, games] = book.lately.map((m) => m.get(pid) ?? none);
    const recent = sum(personalOwn),
      total = sum(personalSlow) + 1;
    const taste = personalSlow.map((v) => v / total);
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
      own: personalOwn.map((v) => v / (recent + 1)),
      scrims: book.scrims.get(scrimKey) ?? none,
      played: book.played.get(pid) ?? none,
      wins: book.wins.get(pid) ?? none,
      recent,
      alike: share(alike),
      winning: won.map((v, c) => (v + 2) / (games[c] + 4) - 0.5),
    };
    this.habits.set(key, h);
    return h;
  }

  /**
   * How much every champion in role `r` is drawn to `champ`: log(seen in one draft / expected by chance), pulled
   * towards 0 when games are few. `champ` plays role `q` on the same team, or on the other one.
   */
  private pull(team: "same" | "other", r: number, champ: number, q: number): Vec {
    const key = ((r * 5 + q) * this.n + champ) * 2 + (team === "same" ? 0 : 1);
    let v = this.pulls.get(key);
    if (!v) {
      const { book, n } = this;
      const joint = team === "same" ? book.together : book.against;
      const from = book.cell(r, 0, q, champ),
        other = book.seated[q][champ] / (2 * book.paired + 1e-9),
        mine = book.seated[r];
      v = new Float64Array(n);
      for (let c = 0; c < n; c++) v[c] = Math.log((joint[from + c] + model.few) / (mine[c] * other + model.few));
      this.pulls.set(key, v);
    }
    return v;
  }
  /** Champions of role `r` that pros draft with `champ` in role `q`. */
  draftedWith(r: number, champ: number, q: number): Vec {
    return this.pull("same", r, champ, q);
  }
  /** Champions of role `r` that pros draft into `champ` in role `q`. With q === r that is the lane opponent. */
  draftedInto(r: number, champ: number, q: number): Vec {
    return this.pull("other", r, champ, q);
  }

  /** Bans that opponents aimed at a team, per champion, and the recent games they come from. */
  private aimedAt(team: string, late: 0 | 1): { bans: Vec; games: number } {
    return {
      bans: this.book.bansAt[late].get(team) ?? new Float64Array(this.n),
      games: this.book.teamGames.get(team) ?? 0,
    };
  }
  /**
   * How often opponents open with a ban on each champion against this team, for champions this player has shown on
   * stage. A pick that is always banned never shows up in a player's record: the bans are the only trace it leaves.
   */
  targeted(team: string, pid: string): Vec {
    const { bans, games } = this.aimedAt(team, 0);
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
      home = renorm(this.home[r], open),
      alike = renorm(h.alike, open);
    return own.map((v, c) => m.own * v + m.meta * meta[c] + m.home * home[c] + m.alike * alike[c]);
  }

  /** Before a game starts: what this player is likely to end up on, given the champions already burned. */
  before(pid: string, r: Role, open: Mask, rebanned: Mask, game: number): Vec {
    const w = preWeights(game);
    const pool = this.pool(pid, r, open),
      hot = renorm(this.metaFast[r], open),
      { winning } = this.habit(pid, r);
    const u = pool.map(
      (v, c) =>
        w.pool * Math.log(v + 0.002) +
        w.hot * Math.log(hot[c] + 0.002) +
        w.contested * Math.log(this.contested[c] + 0.02) +
        (rebanned[c] ? w.rebanned : 0) +
        w.winning * winning[c] +
        w.abroad * this.abroad[c],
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

  /** Chance that each role still has to be picked. */
  empty(picks: number[], team: Team): number[] {
    const roles = this.roles(picks, team);
    return ROLE_IDS.map((r) => clamp(1 - roles.reduce((s, row) => s + row[r], 0)));
  }

  /** The clues behind a live forecast for one role, one array per clue. */
  clues(m: Moment, r: Role): Record<LiveClue, Vec> {
    const { n } = this,
      pid = m.us.pids[r];
    const hot = renorm(this.metaFast[r], m.open),
      lean = this.damageLean(m.ours),
      ph = phaseOf(m.slot);
    // A pick can also take something away from the other side, until their laner is locked in.
    const theyNeed = this.empty(m.theirs, m.them)[r];
    const none = () => new Float64Array(n);
    const synergy = none(),
      partner = none(),
      versus = none(),
      lane = none();
    this.roles(m.ours, m.us).forEach((row, i) => {
      const rest = row.reduce((s, v, q) => (q === r ? s : s + v), 1e-9);
      row.forEach((v, q) => {
        // Bot and support share a lane.
        if (q !== r && v > 0) add(r + q === 7 ? partner : synergy, this.draftedWith(r, m.ours[i], q), v / rest);
      });
    });
    this.roles(m.theirs, m.them).forEach((row, i) =>
      row.forEach((v, q) => add(q === r ? lane : versus, this.draftedInto(r, m.theirs[i], q), v)),
    );
    return {
      pool: this.pool(pid, r, m.open).map((v) => Math.log(v + 0.002)),
      hot: hot.map((v) => Math.log(v + 0.002)),
      contested: this.contested.map((v) => Math.log(v + 0.02)),
      rebanned: Float64Array.from(m.rebanned),
      winning: this.habit(pid, r).winning,
      abroad: this.abroad,
      wanted: this.pool(m.them.pids[r], r, m.open).map((v) => Math.log(v + 0.002) * theyNeed),
      targeted: this.targeted(m.us.id, pid),
      synergy,
      partner,
      versus,
      lane,
      timing: Float64Array.from({ length: n }, (_, c) => this.timing[c * 3 + ph]),
      balance: this.phys.map((p, c) => -lean * (p - 0.55) * this.weight[c] * 100),
    };
  }

  /** If this role is picked now: the chance of every champion, how strongly the best of them pull, and why. */
  live(m: Moment, r: Role): Live {
    const clues = this.clues(m, r);
    const u = new Float64Array(this.n),
      weights = liveWeights(m.game, m.slot);
    for (const k of LIVE) add(u, clues[k], weights[k]);
    const legal = this.legal(m.us.pids[r], r, m.open);
    let top = -Infinity;
    for (let c = 0; c < this.n; c++) if (legal[c] && u[c] > top) top = u[c];
    let all = 0;
    for (let c = 0; c < this.n; c++) if (legal[c]) all += Math.exp(u[c] - top);
    return { p: softmax(u, legal), pull: top === -Infinity ? -50 : top + Math.log(all), clues };
  }

  /** P(champion i plays role r) from the champions and players alone, so flex picks stay ambiguous like on stage. */
  roles(picks: number[], team: Team): number[][] {
    if (!picks.length) return [];
    const plan = team.plan ?? {};
    const key = `${picks.map((c) => `${c}:${plan[c] ?? ""}`).join()}/${team.pids.join()}`;
    const known = this.seatings.get(key);
    if (known) return known;
    const w = picks.map((c) =>
      ROLE_IDS.map((r) =>
        plan[c] === undefined
          ? this.fillShare[r][c] + 0.6 * this.habit(team.pids[r], r).own[c] + 1e-4
          : Number(plan[c] === r),
      ),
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
    const out = post.map((row) => row.map((v) => v / total));
    this.seatings.set(key, out);
    return out;
  }

  /** The next pick: which role, which champion, and the clues behind it. */
  next(m: Moment): Next {
    const openRole = this.empty(m.ours, m.us),
      enemy = this.roles(m.theirs, m.them);
    const by = ROLE_IDS.map((r) => this.live(m, r));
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
        w.pull * by[r].pull,
    );
    const q = softmax(
      u,
      Uint8Array.from(openRole, (v) => (v > 0.02 ? 1 : 0)),
    ).map((v, r) => v * openRole[r]);
    const role = share(q);
    const p = new Float64Array(this.n);
    for (const r of ROLE_IDS) add(p, by[r].p, role[r]);
    return { p, role: Array.from(role), openRole, by };
  }

  /** What one role ends up on, averaged over the picks the team still has to make: early picks look for other things. */
  eventually(m: Moment, r: Role): Vec {
    const left = picksLeft(m.first, m.slot);
    if (!left.length) left.push(2);
    const out = new Float64Array(this.n);
    for (const phase of new Set(left))
      add(out, this.live({ ...m, slot: 3 * phase }, r).p, left.filter((v) => v === phase).length / left.length);
    return out;
  }

  /** Chance the team wants each champion at some point in this draft if nobody interferes. */
  wish(m: Moment): Vec {
    const isOpen = this.empty(m.ours, m.us);
    const miss = new Float64Array(this.n).fill(1);
    for (const r of ROLE_IDS) {
      if (isOpen[r] < 0.02) continue;
      const p = this.eventually(m, r);
      for (let c = 0; c < this.n; c++) miss[c] *= 1 - isOpen[r] * p[c];
    }
    return miss.map((v) => 1 - v);
  }

  /**
   * Which champion a team bans next. `m` is seen from the banning team. The first three bans are made blind: they answer
   * the last game, the meta and the players. The last two are read off the board, so they have weights of their own.
   */
  ban(m: Moment, bannedBefore: Mask): Vec {
    const { n } = this,
      late = isLate(m.slot);
    const theirs = this.wish(flip(m)),
      mine = this.wish(m);
    const w = late ? model.ban2 : model.ban1;
    const isOpen = this.empty(m.theirs, m.them),
      habits = ROLE_IDS.map((r) => this.habit(m.them.pids[r], r));
    const ofOpen = (f: (r: Role) => number) => Math.max(...ROLE_IDS.map((r) => f(r) * isOpen[r]));
    const usual = this.book.teamBans[late].get(m.us.id) ?? new Float64Array(n);
    const seen = sum(usual),
      used = renorm(usual, m.open);
    const { bans, games } = this.aimedAt(m.them.id, late),
      rate = this.banRate[late];
    const u = theirs.map(
      (v, c) =>
        w.their_pick * Math.log(v + 0.0003) +
        w.their_roles * ROLE_IDS.reduce<number>((s, r) => s + this.fillShare[r][c] * isOpen[r], 0) +
        w.their_comfort * Math.log(ofOpen((r) => habits[r].own[c]) + 0.01) +
        w.their_winning * ofOpen((r) => habits[r].winning[c]) +
        w.aimed * Math.log((bans[c] + 4 * rate[c]) / (games + 4) + 0.01) +
        (bannedBefore[c] ? w.ban_repeat : 0) +
        w.ban_meta * Math.log(this.worldBan[c] + 0.01) +
        w.ban_habit * Math.log(used[c] * (seen / (seen + 10)) + 0.003) +
        w.contested * Math.log(this.contested[c] + 0.02) +
        w.abroad * this.abroad[c] +
        w.own_pick * Math.log(mine[c] + 0.003),
    );
    return softmax(
      u,
      m.open.map((o, c) => (o && this.contested[c] + theirs[c] > 0.0005 ? 1 : 0)),
    );
  }
}

/** One role, if it is picked now. */
export interface Live {
  p: Vec;
  pull: number;
  clues: Record<LiveClue, Vec>;
}

export interface Next {
  p: Vec;
  role: number[];
  openRole: number[];
  by: Live[];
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
