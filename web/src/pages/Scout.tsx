import { useEffect, useMemo, useState } from "react";
import { banHabits, earlyGame, heat, movement, type Objective, unusual } from "../engine/early";
import { ROLE_IDS } from "../engine/log";
import { END, type Mover, type Paths, START } from "../engine/paths";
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
          <Lanes />
          <Firsts />
          <Bans />
        </div>
      </div>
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

/** Who wins lane: gold at 15 minutes, one bar per player. */
function Lanes() {
  const { world, player } = useDesk();
  const { f, history, them } = world;
  const early = useMemo(() => earlyGame(f, history, them.id, them.pids), [f, history, them]);
  const top = Math.max(400, ...early.gold.map(Math.abs));
  return (
    <section className="lanes">
      <h2>Gold at 15</h2>
      <ul>
        {ROLE_IDS.map((r) => {
          const v = early.gold[r];
          const width = (50 * Math.abs(v)) / top;
          return (
            <li key={r}>
              <RoleIcon role={r} size={20} />
              <span>{player(them.pids[r])}</span>
              <span className="swing">
                <i
                  data-up={v >= 0 || undefined}
                  style={{ width: `${width}%`, left: v >= 0 ? "50%" : `${50 - width}%` }}
                />
              </span>
              <b>
                {v >= 0 ? "+" : "−"}
                {Math.round(Math.abs(v) / 10) * 10}
              </b>
            </li>
          );
        })}
      </ul>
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

function Bans() {
  const { world, short, show, name } = useDesk();
  const { f, history, them, us, log } = world;
  const bans = useMemo(() => banHabits(f, history, them.id, us.id, 7), [f, history, them.id, us.id]);
  return (
    <section className="ban-habits">
      <h2>Bans {bans.versusUs ? `v ${short(us.id)}` : ""}</h2>
      <ul>
        {bans.rows.map(({ champ, games }) => (
          <li key={champ}>
            <button
              type="button"
              onClick={() =>
                show({
                  title: `${short(them.id)} banned ${name(champ)}`,
                  lines: games.map((x) => ({ series: x.series, gameNo: x.game.no })),
                })
              }
            >
              <Champ champ={log.champs[champ]} size={52} />
              <b>
                {games.length}
                <small>/{bans.of}</small>
              </b>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
