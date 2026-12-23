import { useEffect, useMemo, useState } from "react";
import { type BanRow, banHabits, earlyGame, heat, movement, type Objective, unusual } from "../engine/early";
import { ROLE_IDS } from "../engine/log";
import { END, type Mover, type Paths, START } from "../engine/paths";
import { type Measure, type Ranked, ratings } from "../engine/players";
import { type Habit, habits } from "../engine/scout";
import { useDesk } from "../state";
import { pct, Switch } from "../ui/bits";
import { Champ } from "../ui/Champ";
import { At, Rift } from "../ui/Rift";
import { RoleIcon } from "../ui/Role";

let loading: Promise<Paths> | null = null;
/** The movement file is only needed here, so it is only fetched here. */
function usePaths(): Paths | null {
  const [paths, setPaths] = useState<Paths | null>(null);
  useEffect(() => {
    loading ??= fetch("./data/paths.json").then((r) => (r.ok ? r.json() : {}));
    loading.then(setPaths).catch(() => setPaths({}));
  }, []);
  return paths;
}

export function Scout() {
  const { world, short } = useDesk();
  return (
    <>
      <div className="page-head">
        <h1>
          How {short(world.them.id)} play early <span>last two splits</span>
        </h1>
      </div>
      <div className="scout">
        <Movement />
        <div className="scout-side">
          <Tells />
          <Firsts />
          <Bans />
        </div>
      </div>
      <HeadToHead />
    </>
  );
}

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}`;
const WINDOW = 105;

function Movement() {
  const { world, player } = useDesk();
  const { f, history, them } = world;
  const paths = usePaths();
  const [role, setRole] = useState<Mover>(1);
  const [blue, setBlue] = useState(true);
  const [odd, setOdd] = useState(false);
  /** The middle of the stretch being shown, or null for the whole early game. */
  const [at, setAt] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const pid = them.pids[role];

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setAt((t) => (t === null || t >= END - 40 ? START + 40 : t + 10)), 110);
    return () => clearInterval(timer);
  }, [playing]);

  const moves = useMemo(
    () => (paths ? movement(f, history, paths, them.id, pid, role, blue) : null),
    [paths, f, history, them.id, pid, role, blue],
  );
  const picture = useMemo(() => {
    if (!moves) return undefined;
    const [from, to] = at === null ? [START, END] : [at - WINDOW / 2, at + WINDOW / 2];
    const own = heat(moves.theirs, from, to);
    return odd ? unusual(own, heat(moves.league, from, to)) : own;
  }, [moves, at, odd]);
  const ganks = useMemo(() => earlyGame(f, history, them.id, them.pids).ganks, [f, history, them]);
  const lanes = ganks[0] + ganks[2] + ganks[3] + ganks[4] || 1;
  const badge = (share: number, x: number, y: number, lane: string) => (
    <At x={x} y={y}>
      <span className="gank">
        {lane} {pct(share / lanes)}
      </span>
    </At>
  );

  return (
    <section className="movement">
      <div className="movement-head">
        <Switch
          label="Player"
          value={role}
          onChange={setRole}
          options={([1, 4] as const).map((r) => ({
            value: r,
            text: (
              <>
                <RoleIcon role={r} size={18} /> {player(them.pids[r])}
              </>
            ),
          }))}
        />
        <Switch
          label="Side"
          value={blue ? 1 : 0}
          onChange={(v) => setBlue(v === 1)}
          options={[
            { value: 1, text: "Blue side" },
            { value: 0, text: "Red side" },
          ]}
        />
      </div>
      <Rift heat={picture} tone={blue ? "us" : "them"}>
        {role === 1 && (
          <>
            {badge(ganks[0], 0.13, 0.87, "Top")}
            {badge(ganks[2], 0.5, 0.5, "Mid")}
            {badge(ganks[3] + ganks[4], 0.87, 0.13, "Bot")}
          </>
        )}
        {moves && moves.games === 0 && <p className="rift-note">No recent games on this side</p>}
      </Rift>
      <p className="rift-key">
        <i data-tone={blue ? "us" : "them"} />{" "}
        {odd ? `Where ${player(pid)} goes more than others` : `Where ${player(pid)} is`}
        {role === 1 && <span>Numbers: who his early kills are on</span>}
      </p>
      <div className="timeline">
        <button
          type="button"
          className="play"
          onClick={() => setPlaying(!playing)}
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <input
          type="range"
          min={START + 40}
          max={END - 40}
          step={10}
          value={at ?? START + 40}
          aria-label="Game time"
          onChange={(e) => {
            setPlaying(false);
            setAt(Number(e.target.value));
          }}
        />
        <button
          type="button"
          aria-pressed={at === null}
          onClick={() => {
            setPlaying(false);
            setAt(null);
          }}
        >
          {at === null ? "All 14 min" : clock(at)}
        </button>
        <button
          type="button"
          aria-pressed={odd}
          onClick={() => setOdd(!odd)}
          title="Only where he goes more than others"
        >
          v league
        </button>
      </div>
    </section>
  );
}

/** Two or three things that stand out more than luck would explain. */
function Tells() {
  const { world, show } = useDesk();
  const { f, history, them, us, log } = world;
  const report = useMemo(() => habits(f, history, them.id, us.id), [f, history, them.id, us.id]);
  const open = (h: Habit) =>
    show({ title: h.text, lines: h.proof.map((p) => ({ series: p.series, gameNo: p.game.no, note: p.note })) });
  const card = (h: Habit, sure: boolean) => (
    <li key={h.id} data-sure={sure || undefined}>
      <button type="button" disabled={!h.proof.length} onClick={() => open(h)} title={h.text}>
        {h.champ !== undefined && <Champ champ={log.champs[h.champ]} size={44} />}
        <span>
          <b>{h.short}</b>
          <small>{h.base}</small>
        </span>
        <strong>{h.figure}</strong>
      </button>
    </li>
  );
  const sure = report.habits.slice(0, 4);
  const maybe = report.leans.filter((h) => !h.id.startsWith("ban-")).slice(0, Math.max(0, 5 - sure.length));
  return (
    <section className="tells">
      <h2>Tells</h2>
      <ul>{sure.map((h) => card(h, true))}</ul>
      {maybe.length > 0 && (
        <>
          <h3>Maybe</h3>
          <ul>{maybe.map((h) => card(h, false))}</ul>
        </>
      )}
    </section>
  );
}

const FIRSTS: { id: Objective; text: string }[] = [
  { id: "grubs", text: "Grubs" },
  { id: "dragon", text: "Drake" },
  { id: "herald", text: "Herald" },
  { id: "tower", text: "Tower" },
];

/** How often they get to each early objective first. */
function Firsts() {
  const { world } = useDesk();
  const { f, history, them } = world;
  const { first } = useMemo(() => earlyGame(f, history, them.id, them.pids), [f, history, them]);
  return (
    <section className="firsts">
      <h2>First to</h2>
      <ul>
        {FIRSTS.map(({ id, text }) => (
          <li key={id}>
            <svg viewBox="0 0 44 44" role="img" aria-label={`${text} ${pct(first[id])}`}>
              <circle cx="22" cy="22" r="18" className="ring" />
              <circle
                cx="22"
                cy="22"
                r="18"
                className="ring-on"
                strokeDasharray={`${113.1 * first[id]} 113.1`}
                transform="rotate(-90 22 22)"
              />
              <text x="22" y="26.500" textAnchor="middle">
                {pct(first[id])}
              </text>
            </svg>
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Who they ban: the three they come with, and the two they make against the draft in front of them. */
function Bans() {
  const { world, short } = useDesk();
  const { f, history, them, us } = world;
  const bans = useMemo(() => banHabits(f, history, them.id, us.id), [f, history, them.id, us.id]);
  return (
    <section className="ban-habits">
      <h2>Bans {bans.versusUs ? `v ${short(us.id)}` : ""}</h2>
      <div>
        <BanRows title="First three" rows={bans.opening} of={bans.of} />
        <BanRows title="Last two" rows={bans.closing} of={bans.of} />
      </div>
    </section>
  );
}

function BanRows({ title, rows, of }: { title: string; rows: BanRow[]; of: number }) {
  const { world, short, show, name } = useDesk();
  return (
    <section>
      <h3>{title}</h3>
      <ul>
        {rows.map(({ champ, games }) => (
          <li key={champ}>
            <button
              type="button"
              onClick={() =>
                show({
                  title: `${short(world.them.id)} banned ${name(champ)}`,
                  lines: games.map((x) => ({ series: x.series, gameNo: x.game.no })),
                })
              }
            >
              <Champ champ={world.log.champs[champ]} size={48} />
              <b>
                {games.length}
                <small>/{of}</small>
              </b>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const TUGS: { id: Measure; title: string; hint: string; show: (v: number) => string }[] = [
  {
    id: "gold",
    title: "Gold at 15",
    hint: "Average gold lead over his lane opponent at 15 minutes",
    show: (v) => `${v < 0 ? "−" : "+"}${Math.round(Math.abs(v) / 10) * 10}`,
  },
  {
    id: "bans",
    title: "Opening bans per game",
    hint: "First three bans that take away a champion he plays",
    show: (v) => v.toFixed(2),
  },
  {
    id: "pool",
    title: "Champions in 20 games",
    hint: "Different champions he brings in 20 games",
    show: (v) => v.toFixed(1),
  },
];
const nth = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;

/** Both line-ups, role by role, each player ranked against everyone who plays his role in the league. */
function HeadToHead() {
  const { world, short, player } = useDesk();
  const { f, history, us, them, log } = world;
  const league = f.book.leagueId;
  const rated = useMemo(() => ratings(f.book, history, league), [f, history, league]);
  return (
    <section className="heads">
      <h2>
        Head to head <small>rank among {log.leagues[league]} players in his role</small>
      </h2>
      <div className="heads-table" role="table" aria-label="Players compared">
        <div role="row" className="heads-top">
          <b role="columnheader" data-who="us">
            {short(us.id)}
          </b>
          {TUGS.map((t) => (
            <span role="columnheader" key={t.id} title={t.hint}>
              {t.title}
            </span>
          ))}
          <b role="columnheader" data-who="them">
            {short(them.id)}
          </b>
        </div>
        {ROLE_IDS.map((r) => {
          const pair = { us: rated.get(us.pids[r]), them: rated.get(them.pids[r]) };
          return (
            <div role="row" key={r}>
              <b role="rowheader" data-who="us">
                {player(us.pids[r])} <RoleIcon role={r} size={20} />
              </b>
              {TUGS.map((t) => (
                <Tug key={t.id} title={t.title} us={pair.us?.[t.id]} them={pair.them?.[t.id]} show={t.show} />
              ))}
              <b role="rowheader" data-who="them">
                <RoleIcon role={r} size={20} /> {player(them.pids[r])}
              </b>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** One measure for two players, pulling away from the middle. The bar is the rank, the number is the measure. */
function Tug({
  title,
  us,
  them,
  show,
}: {
  title: string;
  us?: Ranked | null;
  them?: Ranked | null;
  show: (v: number) => string;
}) {
  const side = (who: "us" | "them", x?: Ranked | null) => (
    <span
      className="tug-side"
      data-who={who}
      data-first={x?.rank === 1 || undefined}
      title={x ? `${nth(x.rank)} of ${x.of}` : "Too few stage games to rate"}
    >
      <span className="tug-text">
        <b>{x ? show(x.value) : "?"}</b>
        <small>{x ? nth(x.rank) : "new"}</small>
      </span>
      <i>{x && <i style={{ width: `${(100 * (x.of - x.rank + 1)) / x.of}%` }} />}</i>
    </span>
  );
  return (
    <span role="cell" className="tug" data-title={title}>
      {side("us", us)}
      {side("them", them)}
    </span>
  );
}
