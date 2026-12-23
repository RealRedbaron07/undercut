/**
 * What a team keeps doing. Every habit is measured against the rest of its league over the same months and carries its
 * sample. It is only called a habit when it still holds in the latest games and luck cannot explain it, counting
 * everything that was looked at.
 */
import type { Forecaster } from "./forecast";
import { type Early, type Game, plays, ROLE_IDS, type Role, type Series, sideOf } from "./log";
import { luckOfAverage, luckOfCount, luckOfSeries, standOut } from "./luck";

const DAY = 86_400_000;
const WINDOW_DAYS = 200;
const WINDOW_GAMES = 50;

export interface Ref {
  series: Series;
  game: Game;
  note?: string;
}

export interface Habit {
  id: string;
  /** The whole claim in one sentence, for the evidence list. */
  text: string;
  /** How a coach would put it, in a few words. */
  short: string;
  /** The number that goes with it. */
  figure: string;
  /** A champion to show with it, if it is about one. */
  champ?: number;
  /** What the league does, for comparison. */
  base: string;
  value: number;
  baseValue: number;
  scale: "share" | "gold";
  n: number;
  unit: string;
  /** How often a perfectly average team would show a gap this big. */
  luck: number;
  proof: Ref[];
}

export interface Report {
  /** How many things were looked at. The more, the higher the bar. */
  checked: number;
  habits: Habit[];
  /** Odd enough to look at on video, not solid enough to plan around. */
  leans: Habit[];
}

type Entry = { series: Series; game: Game };

export function recentGames(history: Series[], team: string, now: number): { refs: Entry[]; league: Entry[] } {
  const inside = history.filter((s) => s.date >= now - WINDOW_DAYS * DAY);
  const flat = (list: Series[]) => list.flatMap((series) => series.games.map((game) => ({ series, game })));
  const refs = flat(inside.filter((s) => plays(s, team))).slice(-WINDOW_GAMES);
  const home = refs.at(-1)?.series.league;
  return { refs, league: flat(inside.filter((s) => s.league === home)) };
}

const plural: Record<Role, string> = {
  0: "top laners",
  1: "junglers",
  2: "mid laners",
  3: "bot laners",
  4: "supports",
};
const nameOf: Record<Role, string> = { 0: "top", 1: "jungle", 2: "mid", 3: "bot", 4: "support" };
const pct = (v: number) => `${Math.round(100 * v)}%`;
const gold = (v: number) => `${v < 0 ? "−" : "+"}${Math.round(Math.abs(v) / 10) * 10}`;
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
const teamsOf = (g: Game) => [g.blue, g.red];

/** A team's first bans of a draft come before any pick, the rest against the draft on the board. */
export const OPENING_BANS = 3;
export const bansOf = (g: Game, team: string): number[] =>
  g.actions.filter((a) => !a.pick && (a.blue ? g.blue : g.red) === team).map((a) => a.champ);

/** Pick order of one team in a game; nothing where the feed only lists the seats. */
function picks(g: Game, team: string): { slot: number; champ: number; role: Role }[] {
  if (!g.drafted) return [];
  const side = sideOf(g, team);
  let slot = 0;
  const out: { slot: number; champ: number; role: Role }[] = [];
  for (const a of g.actions) {
    if (!a.pick) continue;
    if (a.blue === (side === 0))
      out.push({ slot, champ: a.champ, role: g.seats[side].findIndex((s) => s.champ === a.champ) as Role });
    slot++;
  }
  return out;
}

/** What a question found in a list of games. */
interface Reading {
  value: number;
  n: number;
  proof: Ref[];
  luck: () => number;
}

interface Question {
  id: string;
  /** Only the clearest answer of a family is shown: a team cannot have five favourite roles. */
  family: string;
  unit: string;
  scale: Habit["scale"];
  baseValue: number;
  base: string;
  minimum: number;
  text: (r: Reading) => string;
  short: (r: Reading) => string;
  champ?: number;
  read: (games: Entry[]) => Reading;
  /** Only doing it more than others counts. */
  onlyMore?: boolean;
}

/** One value per series, from (hits, chances) per game. */
function perSeries(rows: { id: string; hit: number; of: number }[]): number[] {
  const by = new Map<string, [number, number]>();
  for (const r of rows) {
    const v = by.get(r.id) ?? [0, 0];
    by.set(r.id, [v[0] + r.hit, v[1] + r.of]);
  }
  return [...by.values()].filter(([, of]) => of > 0).map(([hit, of]) => hit / of);
}

/** Big enough for a coach to care, whatever the statistics say. */
function matters(q: Question, all: Reading): boolean {
  const gap = all.value - q.baseValue;
  if (q.onlyMore) return gap > 0.1 && all.proof.length >= 3 && new Set(all.proof.map((p) => p.series.id)).size >= 2;
  return Math.abs(gap) >= (q.scale === "gold" ? 150 : 0.04);
}

/** True over the whole window and still true in the latest half of it, which keeps out bans from an old patch. */
function stillHolds(q: Question, all: Reading, refs: Entry[]): boolean {
  const late = q.read(refs.slice(-Math.ceil(refs.length / 2)));
  const gap = all.value - q.baseValue,
    lateGap = late.value - q.baseValue;
  return late.n >= q.minimum / 2 && gap * lateGap > 0 && Math.abs(lateGap) >= Math.abs(gap) / 2;
}

export function habits(f: Forecaster, history: Series[], team: string, us: string | null): Report {
  const { log, now } = f.book;
  const { refs, league } = recentGames(history, team, now);
  if (refs.length < 6) return { checked: 0, habits: [], leans: [] };
  const latest = refs.at(-1)!.game,
    seat = (r: Role) => latest.seats[sideOf(latest, team)][r].pid;
  const who = (r: Role) => (log.players.get(seat(r)) ?? nameOf[r]).trim();
  const champ = (c: number) => log.champs[c].name;
  const questions: Question[] = [];

  // --- bans: which role do they open on, and which one do they close with the last two?
  for (const when of ["open", "close"] as const) {
    const bansIn = (g: Game, id: string) =>
      when === "open" ? bansOf(g, id).slice(0, OPENING_BANS) : bansOf(g, id).slice(OPENING_BANS);
    for (const r of ROLE_IDS) {
      const aimed = (g: Game, id: string) => bansIn(g, id).reduce((s, c) => s + f.fillShare[r][c], 0);
      const all = league.flatMap(({ game }) => teamsOf(game).map((id) => [aimed(game, id), bansIn(game, id).length]));
      const base = all.reduce((s, v) => s + v[0], 0) / (all.reduce((s, v) => s + v[1], 0) || 1);
      const those = when === "open" ? "first three bans" : "last two bans";
      questions.push({
        id: `${when}-${r}`,
        family: when,
        unit: "bans",
        scale: "share",
        minimum: 30,
        baseValue: base,
        base: `${those}, league ${pct(base)}`,
        text: (x) => `Aim ${pct(x.value)} of their ${those} at ${plural[r]}`,
        short: (x) =>
          when === "open"
            ? `${x.value > base ? "Open by banning" : "Rarely open on"} ${plural[r]}`
            : `${x.value > base ? "Close out" : "Rarely close out"} ${plural[r]} late`,
        read: (list) => {
          const rows = list.map((x) => ({
            id: x.series.id,
            hit: aimed(x.game, team),
            of: bansIn(x.game, team).length,
          }));
          const of = rows.reduce((s, x) => s + x.of, 0);
          return {
            value: rows.reduce((s, x) => s + x.hit, 0) / (of || 1),
            n: of,
            luck: () => luckOfAverage(perSeries(rows), base),
            proof: list
              .map((x) => ({
                ...x,
                note: bansIn(x.game, team)
                  .filter((c) => f.fillShare[r][c] > 0.5)
                  .map(champ)
                  .join(", "),
              }))
              .filter((x) => x.note),
          };
        },
      });
    }
  }

  // --- the champion they refuse to play against: against us if we have met enough, otherwise against anyone
  const openIn = (s: Series, g: Game, c: number) =>
    !s.games.some((x) => x.no < g.no && x.seats.some((side) => side.some((p) => p.champ === c)));
  const met = us ? refs.filter((x) => plays(x.series, us)) : [];
  const facing = new Set(met.length >= 8 ? met : refs);
  const label = met.length >= 8 ? ` against ${log.teams.get(us!)?.short ?? "us"}` : "";
  const bannedBySomeone = new Set(
    league.flatMap(({ game }) => game.actions.filter((a) => !a.pick).map((a) => a.champ)),
  );
  for (const c of bannedBySomeone) {
    const everybody = perSeries(
      league.flatMap(({ series, game }) =>
        openIn(series, game, c)
          ? teamsOf(game).map((id) => ({ id: `${series.id}/${id}`, hit: Number(bansOf(game, id).includes(c)), of: 1 }))
          : [],
      ),
    );
    const base = mean(everybody);
    questions.push({
      id: `ban-${c}`,
      family: `ban-${c}`,
      unit: "games",
      scale: "share",
      minimum: 6,
      baseValue: base,
      base: `league ${pct(base)}`,
      onlyMore: true,
      text: (x) => `Ban ${champ(c)} ${x.proof.length} of the ${x.n} times it was open${label}`,
      short: () => `Keep banning ${champ(c)}${label ? " v us" : ""}`,
      champ: c,
      read: (list) => {
        const open = list.filter((x) => facing.has(x) && openIn(x.series, x.game, c)),
          proof = open.filter((x) => bansOf(x.game, team).includes(c));
        return {
          value: proof.length / (open.length || 1),
          n: open.length,
          proof,
          luck: () =>
            luckOfSeries(
              perSeries(open.map((x) => ({ id: x.series.id, hit: Number(proof.includes(x)), of: 1 }))),
              everybody,
            ),
        };
      },
    });
  }

  // --- which role opens the draft, and which one they keep for last
  const slotRole = (list: Entry[], ids: (g: Game) => string[], which: "first" | "last") =>
    list.flatMap((x) =>
      ids(x.game).flatMap((id) => {
        const p = picks(x.game, id),
          one = which === "first" ? (p[0]?.slot === 0 ? p[0] : undefined) : p[4];
        return one && one.role >= 0 ? [{ ...x, role: one.role, note: champ(one.champ) }] : [];
      }),
    );
  for (const which of ["first", "last"] as const) {
    const rest = slotRole(league, teamsOf, which);
    for (const r of ROLE_IDS) {
      const base = rest.filter((x) => x.role === r).length / (rest.length || 1);
      questions.push({
        id: `${which}-${r}`,
        family: which,
        unit: "drafts",
        scale: "share",
        minimum: 8,
        baseValue: base,
        base: `league ${pct(base)}`,
        text: (x) =>
          which === "first"
            ? `With first pick, open with a ${nameOf[r]} champion ${pct(x.value)} of the time`
            : `Save ${nameOf[r]} for their last pick ${pct(x.value)} of the time`,
        short: (x) =>
          which === "first"
            ? `${x.value > base ? "Open with" : "Never open with"} ${nameOf[r]}`
            : `${x.value > base ? "Hold" : "Rarely hold"} ${nameOf[r]} for last pick`,
        read: (list) => {
          const l = slotRole(list, () => [team], which),
            proof = l.filter((x) => x.role === r);
          return {
            value: proof.length / (l.length || 1),
            n: l.length,
            proof,
            luck: () => luckOfCount(proof.length, l.length, base),
          };
        },
      });
    }
  }

  // --- how far off-script they go once the obvious picks are burned
  const fresh = new Map<Game, [string[], string[]]>();
  const seen = new Map<string, Set<number>>();
  for (const s of history) {
    for (const g of s.games)
      if (g.no >= 3)
        fresh.set(
          g,
          [0, 1].map((side) =>
            g.seats[side]
              .filter((x) => (seen.get(x.pid)?.size ?? 0) >= 5 && !seen.get(x.pid)!.has(x.champ))
              .map((x) => champ(x.champ)),
          ) as [string[], string[]],
        );
    for (const g of s.games)
      for (const side of g.seats)
        for (const x of side) {
          let v = seen.get(x.pid);
          if (!v) seen.set(x.pid, (v = new Set()));
          v.add(x.champ);
        }
  }
  const freshBase = mean(
    league.filter((x) => fresh.has(x.game)).flatMap((x) => fresh.get(x.game)!.map((l) => l.length / 5)),
  );
  questions.push({
    id: "surprise",
    family: "surprise",
    unit: "picks",
    scale: "share",
    minimum: 25,
    baseValue: freshBase,
    base: `league ${pct(freshBase)}`,
    text: (x) => `From Game 3, ${pct(x.value)} of their picks are champions that player had never shown on stage`,
    short: (x) => (x.value > freshBase ? "Pull out new picks from Game 3" : "Stick to known picks late"),
    read: (list) => {
      const l = list
          .filter((x) => fresh.has(x.game))
          .map((x) => ({ ...x, names: fresh.get(x.game)![sideOf(x.game, team)] })),
        values = l.map((x) => x.names.length / 5);
      return {
        value: mean(values),
        n: l.length * 5,
        luck: () => luckOfAverage(values, freshBase),
        proof: l
          .filter((x) => x.names.length)
          .map((x) => ({ series: x.series, game: x.game, note: x.names.join(", ") })),
      };
    },
  });

  // --- the first 14 minutes
  const mineOf = (list: Entry[]) =>
    list.flatMap((x) => {
      const e = x.game.early[sideOf(x.game, team)];
      return e ? [{ x, e }] : [];
    });
  const everyone = league.flatMap((x) => x.game.early).filter((v): v is Early => !!v);
  const solid = (v: number | null): v is number => v !== null;
  const jungle = (
    id: string,
    get: (v: Early) => number | null,
    what: string,
    text: (x: Reading) => string,
    more: string,
    less: string,
  ) => {
    const base = mean(everyone.map(get).filter(solid)) / 100;
    questions.push({
      id,
      family: id,
      unit: "games",
      scale: "share",
      minimum: 10,
      baseValue: base,
      base: `${what}, league ${pct(base)}`,
      text,
      short: (x) => `${who(1)} ${x.value > base ? more : less}`,
      read: (list) => {
        const v = mineOf(list)
          .filter(({ x }) => x.game.seats[sideOf(x.game, team)][1].pid === seat(1))
          .map(({ e }) => get(e))
          .filter(solid)
          .map((q) => q / 100);
        return { value: mean(v), n: v.length, proof: [], luck: () => luckOfAverage(v, base) };
      },
    });
  };
  jungle(
    "invade",
    (v) => v.invade,
    "of his time in their half",
    (x) => `${who(1)} spends ${pct(x.value)} of the first 14 minutes in the enemy half`,
    "invades a lot",
    "stays on his side",
  );
  jungle(
    "botside",
    (v) => v.bot,
    "of his time bot side",
    (x) => `${who(1)} spends ${pct(x.value)} of the first 14 minutes on bot side`,
    "lives on bot side",
    "stays off bot side",
  );
  for (const [key, what, brief] of [
    ["dragon", "the first dragon", "first drake"],
    ["grubs", "the first void grub", "first grubs"],
    ["herald", "Rift Herald", "Herald"],
    ["tower", "the first tower", "first tower"],
  ] as const)
    questions.push({
      id: key,
      family: key,
      unit: "games",
      scale: "share",
      minimum: 10,
      baseValue: 0.5,
      base: "of games they get there first",
      text: (x) => `Take ${what} in ${pct(x.value)} of games`,
      short: (x) => (x.value > 0.5 ? `Go for ${brief}` : `Give up ${brief}`),
      read: (list) => {
        const l = mineOf(list).filter(({ e }) => e[key] !== null),
          hit = l.filter(({ e }) => e[key] === 1);
        return {
          value: hit.length / (l.length || 1),
          n: l.length,
          proof: hit.map(({ x }) => x),
          luck: () => luckOfCount(hit.length, l.length, 0.5),
        };
      },
    });
  for (const r of ROLE_IDS)
    questions.push({
      id: `gold-${r}`,
      family: `gold-${r}`,
      unit: "games",
      scale: "gold",
      minimum: 10,
      baseValue: 0,
      base: "gold at 15 min",
      text: (x) =>
        `${who(r)} is ${x.value >= 0 ? "ahead" : "behind"} by ${Math.round(Math.abs(x.value) / 10) * 10} gold at 15 minutes on average`,
      short: (x) => `${who(r)} ${x.value >= 0 ? "wins lane" : "loses lane"}`,
      read: (list) => {
        const v = mineOf(list)
          .filter(({ x }) => x.game.seats[sideOf(x.game, team)][r].pid === seat(r))
          .map(({ e }) => e.gold15[r])
          .filter(solid);
        return { value: mean(v), n: v.length, proof: [], luck: () => luckOfAverage(v, 0) };
      },
    });

  // Everything with enough games counts towards the bar, whether or not it turned out interesting.
  const asked = questions
    .map((q) => ({ q, all: q.read(refs) }))
    .filter(({ q, all }) => all.n >= q.minimum)
    .map((x) => ({ ...x, luck: x.all.luck() }));
  const clear = standOut(asked.map((x) => x.luck));
  const found = asked
    .map(({ q, all, luck }, i) => ({
      clear: clear[i],
      family: q.family,
      holds: (clear[i] || luck < 0.05) && matters(q, all) && stillHolds(q, all, refs),
      habit: {
        id: q.id,
        text: q.text(all),
        short: q.short(all),
        figure:
          q.scale === "gold"
            ? gold(all.value)
            : q.id.startsWith("ban-")
              ? `${all.proof.length} of ${all.n}`
              : pct(all.value),
        champ: q.champ,
        base: q.base,
        value: all.value,
        baseValue: q.baseValue,
        scale: q.scale,
        n: all.n,
        unit: q.unit,
        luck,
        proof: all.proof,
      },
    }))
    .filter((x) => x.holds)
    .sort((a, b) => a.habit.luck - b.habit.luck)
    .filter((x, i, l) => l.findIndex((y) => y.family === x.family) === i);
  return {
    checked: asked.length,
    habits: found.filter((x) => x.clear).map((x) => x.habit),
    leans: found.filter((x) => !x.clear).map((x) => x.habit),
  };
}

/** Line-up of a team in its latest game before the moment. */
export function lineup(history: Series[], team: string): string[] | null {
  for (let i = history.length - 1; i >= 0; i--)
    if (plays(history[i], team)) {
      const g = history[i].games.at(-1)!;
      return g.seats[sideOf(g, team)].map((s) => s.pid);
    }
  return null;
}

export interface LaneRecord {
  games: number;
  wins: number;
  gold: number | null;
  proof: Ref[];
}

/** Times a champion was really played into another in the same role. */
export function laneRecord(history: Series[], r: Role, champ: number, enemy: number): LaneRecord {
  const proof: Ref[] = [];
  let wins = 0;
  const gold: number[] = [];
  for (const series of history)
    for (const game of series.games)
      for (const side of [0, 1] as const)
        if (game.seats[side][r].champ === champ && game.seats[1 - side][r].champ === enemy) {
          proof.push({ series, game });
          if ((side === 0) === game.blueWon) wins++;
          const v = game.early[side]?.gold15[r];
          if (v !== null && v !== undefined) gold.push(v);
        }
  return { games: proof.length, wins, gold: gold.length ? mean(gold) : null, proof };
}
