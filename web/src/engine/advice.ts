/** What to do with the forecast: who to ban, what to take, and how to answer. */
import beliefs from "../data/beliefs.json";
import { isLate } from "./book";
import { type Rating, rate, tags } from "./explain";
import { type Forecaster, ifLeftOpen, likelyLaner, type Live, type Moment, type Team, topOf } from "./forecast";
import { ROLE_IDS, type Role, type Series } from "./log";
import { type LaneRecord, laneRecord } from "./scout";
import { type Ahead, type DraftGame, laterWant } from "./series";

/** The role with the highest score. */
export const bestRole = (score: (r: Role) => number): Role =>
  ROLE_IDS.reduce((best, r) => (score(r) > score(best) ? r : best));

export interface BanAdvice {
  champ: number;
  role: Role;
  /** How often they really take a champion like this when it is left open. */
  chance: number;
  /** What that player most likely takes instead. */
  instead: number[];
  games: number;
  wins: number;
  /** We might want it ourselves: a pick removes it for the whole series, a ban for one game. */
  weWant: number;
  /** Why they would take it. With picks on the board that is mostly what it does to our draft. */
  why: string[];
}

/** Picked less often than once in 200 times, a champion is an oddity in that role. */
const COMMON = 1 / 200;

/** Worth putting on a coach's sheet: pros play it in the role, or this player has done it before. */
export function proven(f: Forecaster, pid: string, r: Role, champ: number): boolean {
  const habit = f.habit(pid, r);
  return f.roleShare[r][champ] >= COMMON || habit.played[champ] >= 2 || habit.scrims[champ] > 0;
}

/** With fewer stage games than this we cannot say what a player has left. */
const FEW = 15;

export interface PlayerPool {
  champs: Set<number>;
  /** Stage games we have seen him play. */
  games: number;
  /** Too few to know him: most of `champs` is what we expect, not what he has shown. */
  few: boolean;
}

/**
 * The champions a player brings: shown on stage more than once, in heavy use right now, or shown once and banned ever
 * since. For someone we have hardly seen, the ten we expect most, which is mostly what his role plays right now.
 */
export function poolOf(f: Forecaster, team: Team, r: Role): PlayerPool {
  const pid = team.pids[r];
  const { played, own, scrims } = f.habit(pid, r);
  const banned = f.targeted(team.id, pid);
  const games = played.reduce((a, b) => a + b, 0);
  const few = games < FEW;
  const expected = few ? f.pool(pid, r, new Uint8Array(f.n).fill(1)) : [];
  const champs = new Set(topOf(expected, 10).filter((c) => expected[c] > 0.01));
  for (let c = 0; c < f.n; c++) if (played[c] >= 3 || own[c] > 0.03 || scrims[c] > 0 || banned[c] > 0.2) champs.add(c);
  return { champs, games, few };
}

/** `m` is seen from the team we are banning against. */
export function banList(f: Forecaster, m: Moment, ours: Moment, k: number): BanAdvice[] {
  const wish = f.wish(m),
    want = f.wish(ours);
  const openRole = f.empty(m.ours, m.us);
  const by = ROLE_IDS.map((r) => (openRole[r] > 0.02 ? f.eventually(m, r) : null));
  const roleOf = (champ: number) => bestRole((r) => (by[r]?.[champ] ?? 0) * openRole[r]);
  const sound = topOf(wish, k + 10).filter((c) => proven(f, m.us.pids[roleOf(c)], roleOf(c), c));
  const reasons = new Map<Role, Live>();
  return sound.slice(0, k).map((champ) => {
    const role = roleOf(champ);
    const h = f.habit(m.us.pids[role], role);
    let live = reasons.get(role);
    if (!live) reasons.set(role, (live = f.live(m, role)));
    const rest = by[role]!.map((v, c) => (c === champ ? 0 : v));
    return {
      champ,
      role,
      chance: ifLeftOpen(wish[champ]),
      instead: topOf(rest, 2),
      games: h.played[champ],
      wins: h.wins[champ],
      weWant: ifLeftOpen(want[champ]),
      why: tags(f, m, role, champ, live.clues, live.p, isLate(m.slot) === 1),
    };
  });
}

export interface PickAdvice extends Rating {
  champ: number;
  role: Role;
  /** How natural the pick is for our own player. */
  ours: number;
  /** Leave it and they play it at some point before the series ends, this game included. */
  series: number;
}

/** Everything pick advice needs to know about the moment. `m` is ours, `theirs` the same moment from the other side. */
export interface Table {
  f: Forecaster;
  m: Moment;
  theirs: Moment;
  ahead: Ahead[];
}

/** From this chance on, leaving a champion means handing it over. */
export const WANTED = 1 / 3;

function judge({ f, m, theirs, ahead }: Table) {
  const next = f.next(m),
    wish = f.wish(theirs),
    later = laterWant(ahead, "them");
  const advise = (champ: number, role: Role): PickAdvice => {
    const now = ifLeftOpen(wish[champ]);
    return {
      champ,
      role,
      ours: next.p[champ],
      series: now + (1 - now) * later[champ],
      ...rate(f, m, role, champ, next.by[role].clues, next.by[role].p),
    };
  };
  return { next, advise };
}
const known = (t: Table) => (a: PickAdvice) => proven(t.f, t.m.us.pids[a.role], a.role, a.champ);

/** From here on a role counts as one we still have to fill. A flex pick can leave two of them half open. */
const OPEN = 1 / 3;

/** What to take next, whatever the role. */
export function pickList(t: Table, k: number): PickAdvice[] {
  const { next, advise } = judge(t);
  const picks = new Map<number, PickAdvice>();
  const consider = (champ: number, role: Role) => {
    if (next.openRole[role] < OPEN) return;
    const pick = advise(champ, role);
    if (!known(t)(pick)) return;
    const previous = picks.get(champ);
    if (!previous || best(pick, previous) < 0) picks.set(champ, pick);
  };

  for (const champ of topOf(next.p, 14))
    consider(
      champ,
      bestRole((r) => next.role[r] * next.by[r].p[champ]),
    );
  for (const role of ROLE_IDS) {
    if (next.openRole[role] < OPEN) continue;
    const { scrims } = t.f.habit(t.m.us.pids[role], role);
    for (let champ = 0; champ < t.f.n; champ++) if (scrims[champ] > 0) consider(champ, role);
  }
  return [...picks.values()].sort(best).slice(0, k);
}

/** The best pick for every role we have not filled yet, out of what that player really plays. */
export function bestPerRole(t: Table): PickAdvice[] {
  const { next, advise } = judge(t);
  return lineup(
    ROLE_IDS.filter((r) => next.openRole[r] >= OPEN).map((r) => {
      const { champs } = poolOf(t.f, t.m.us, r);
      return topOf(next.by[r].p, 14)
        .filter((champ) => champs.has(champ))
        .map((champ) => advise(champ, r))
        .filter(known(t))
        .sort(best)
        .slice(0, 5);
    }),
  );
}

/** One from each list, never the same champion twice. Two players may want a flex pick: the best line-up decides who gets it. */
export function lineup(lists: PickAdvice[][], taken: PickAdvice[] = []): PickAdvice[] {
  if (!lists.length) return taken;
  const [first, ...rest] = lists;
  const free = first.filter((a) => taken.every((b) => b.champ !== a.champ));
  if (!free.length) return lineup(rest, taken);
  return free.map((a) => lineup(rest, [...taken, a])).reduce((a, b) => (total(b) > total(a) ? b : a));
}

/** Win-rate points per unit of fit and of strength, measured in pipeline/beliefs.py. */
const points = beliefs.beliefs.find((b) => b.id === "fit")!.per_unit!;

/**
 * Stars first, and between equal stars what the player has shown on stage. After that: fit and strength, at the win-rate
 * points they are really linked to, then two judgements: denying them the champion for the rest of a Fearless series,
 * and how natural it is for our player. With fewer games left `series` shrinks, so late in a series the advice stops
 * hoarding.
 */
const best = (a: PickAdvice, b: PickAdvice) =>
  b.stars - a.stars || Number(a.fresh) - Number(b.fresh) || worth(b) - worth(a);
const worth = (a: PickAdvice) =>
  points.fit * a.fit + points.strong * a.strong + 3 * a.series + 2 * Math.log(a.ours + 0.02);
/** A whole line-up by the same rule: no amount of worth makes up for a star, or for having shown it on stage. */
const total = (picks: PickAdvice[]) => picks.reduce((s, a) => s + 1000 * a.stars - 100 * Number(a.fresh) + worth(a), 0);

export interface Answer {
  champ: number;
  /** Stage games our player has on it. */
  games: number;
  record: LaneRecord;
}

/** Answers out of what our player really brings, ranked by how often pros draft them into this champion and how much he uses them. */
export function answers(
  f: Forecaster,
  history: Series[],
  us: Team,
  r: Role,
  enemy: number,
  open: Uint8Array,
  k: number,
): Answer[] {
  const pool = f.pool(us.pids[r], r, open),
    { champs } = poolOf(f, us, r),
    into = f.draftedInto(r, enemy, r);
  const s = pool.map((v, c) =>
    champs.has(c) && c !== enemy && v > 0 ? Math.exp(Math.log(v) * 0.7 + 1.2 * into[c]) : 0,
  );
  const { played } = f.habit(us.pids[r], r);
  return topOf(s, k).map((champ) => ({ champ, games: played[champ], record: laneRecord(history, r, champ, enemy) }));
}

/** The enemy champion that just locked in, with the role we think it plays. */
export function lastEnemyPick(f: Forecaster, g: DraftGame, m: Moment): { champ: number; role: Role } | null {
  const champ = m.theirs.at(-1);
  if (champ === undefined || g.steps.at(-1) !== champ) return null;
  const roles = f.roles(m.theirs, m.them);
  const role = ROLE_IDS.find((r) => likelyLaner(roles, m.theirs, r) === champ);
  return role === undefined ? null : { champ, role };
}
