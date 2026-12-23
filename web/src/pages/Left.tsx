import { useMemo, useState } from "react";
import { bestPerRole, poolOf } from "../engine/advice";
import { has, type Job, JOBS } from "../engine/jobs";
import { ROLE_IDS, type Role } from "../engine/log";
import { goneIn, picksOf, roleName, type Who } from "../engine/series";
import { useDesk, useTable } from "../state";
import { pct, Switch } from "../ui/bits";
import { Champ } from "../ui/Champ";
import { RoleIcon } from "../ui/Role";
import { ScrimsDialog } from "../ui/Scrims";
import { Star } from "../ui/Star";

const SHOWN = 5;
/** A player this short of comfortable picks is worth a warning. */
const LOW = 6;

/** Wins per game beyond what the teams' strength explains, from which a champion counts as winning. */
const WINNING = 0.02;
type Only = Job | "winning";

const seen = (games: number) => (games ? `${games} ${games === 1 ? "game" : "games"} seen` : "no games seen");

interface Option {
  champ: number;
  /** Share of each player's usual picks. */
  weight: Record<Who, number>;
  gone: boolean;
  /** Chance it is still open in the game we are looking at. */
  there: number;
  scrims: Record<Who, number>;
}

/** The question every Fearless draft comes down to, answered with two champion pools facing each other. */
export function Left() {
  const { state, ahead, short, world, scrimText, saveScrims } = useDesk();
  /** Games ahead of the next one, so another opponent or the next game starts at "Now" again. */
  const [look, setLook] = useState(0);
  const [only, setOnly] = useState<Only | null>(null);
  const [scrimsOpen, setScrimsOpen] = useState(false);
  const game = ahead.some((a) => a.game === state.now.no + look) ? state.now.no + look : state.now.no;
  const table = useTable();
  const best = useMemo(() => bestPerRole(table), [table]);
  const practiced = world.scrims.some((pick) => pick.date <= world.now);
  const scrimChampions = new Set(world.scrims.filter((pick) => pick.date <= world.now).map((pick) => pick.champ)).size;
  const burned = [...state.past, state.now].reduce(
    (n, g) => n + picksOf(g, "us").length + picksOf(g, "them").length,
    0,
  );
  return (
    <>
      <div className="page-head">
        <h1>
          What's left <span>{burned ? `${burned} champions gone` : "nothing burned yet"}</span>
        </h1>
        {((best.length > 0 && game === state.now.no) || practiced) && (
          <p className="starred">
            {best.length > 0 && game === state.now.no && (
              <span className="star-legend">
                <Star /> our best pick per role
              </span>
            )}
            {practiced && (
              <span className="scrim-legend">
                <span className="scrim-legend-dot" aria-hidden="true" /> practised in scrims
              </span>
            )}
          </p>
        )}
        <div className="tools">
          <Switch
            label="Look ahead"
            value={game}
            onChange={(g) => setLook(g - state.now.no)}
            options={ahead.map((a) => ({ value: a.game, text: a.game === state.now.no ? "Now" : `Game ${a.game}` }))}
          />
          <div className="chips" role="group" aria-label="Only show">
            <button
              type="button"
              title="Wins more than its teams' strength explains, in every pro league"
              aria-pressed={only === "winning"}
              onClick={() => setOnly(only === "winning" ? null : "winning")}
            >
              Winning
            </button>
            {JOBS.map((j) => (
              <button
                key={j.id}
                type="button"
                title={j.what}
                aria-pressed={only === j.id}
                onClick={() => setOnly(only === j.id ? null : j.id)}
              >
                {j.text}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="rule scrim-rule">
        {burned > 0 && <span>A picked champion is gone for both teams until the series ends.</span>}
        <button type="button" className="quiet" onClick={() => setScrimsOpen(true)}>
          {scrimText
            ? `Scrim picks · ${scrimChampions} ${scrimChampions === 1 ? "champion" : "champions"}`
            : "Add scrim picks"}
        </button>
      </p>
      <div className="duel">
        <div className="duel-head">
          <span data-who="us">{short(state.us)} only</span>
          <span data-who="both">Both want it</span>
          <span data-who="them">{short(state.them)} only</span>
        </div>
        {ROLE_IDS.map((r) => (
          <Lane
            key={r}
            role={r}
            game={game}
            only={only}
            best={game === state.now.no ? best.find((b) => b.role === r)?.champ : undefined}
          />
        ))}
      </div>
      <ScrimsDialog open={scrimsOpen} close={() => setScrimsOpen(false)} value={scrimText} save={saveScrims} />
    </>
  );
}

function Lane({ role, game, only, best }: { role: Role; game: number; only: Only | null; best?: number }) {
  const { world, state, ahead, rules, player } = useDesk();
  const { f, us, them, log } = world;
  const at = ahead.find((a) => a.game === game)!;

  const { mine, both, theirs, count, pools } = useMemo(() => {
    const all = new Uint8Array(f.n).fill(1);
    const gone = goneIn(game, state.past, state.now);
    const pools = { us: poolOf(f, us, role), them: poolOf(f, them, role) };
    const usual = { us: f.pool(us.pids[role], role, all), them: f.pool(them.pids[role], role, all) };
    const scrims = { us: f.habit(us.pids[role], role).scrims, them: f.habit(them.pids[role], role).scrims };
    const options = [...new Set([...pools.us.champs, ...pools.them.champs])].map((c): Option => ({
      champ: c,
      weight: { us: pools.us.champs.has(c) ? usual.us[c] : 0, them: pools.them.champs.has(c) ? usual.them[c] : 0 },
      gone: gone.has(c),
      there: rules.unburned[c] ? at.open[c] : 0,
      scrims: { us: scrims.us[c], them: scrims.them[c] },
    }));
    const side = (list: Option[], by: (o: Option) => number, practice: (o: Option) => number) => {
      const sorted = list.sort((a, b) => Number(practice(b) > 0) - Number(practice(a) > 0) || by(b) - by(a));
      const left = sorted.filter((o) => !o.gone);
      const open = left.slice(0, SHOWN);
      // The one with the star is always on show.
      const star = left.find((o) => o.champ === best);
      if (star && !open.includes(star)) {
        let replace = -1;
        for (let i = open.length - 1; i >= 0; i--) {
          if (!practice(open[i])) {
            replace = i;
            break;
          }
        }
        if (replace >= 0) open[replace] = star;
        else if (open.length < SHOWN) open.push(star);
        else open[SHOWN - 1] = star;
      }
      return { open, more: left.filter((o) => !open.includes(o)), lost: sorted.filter((o) => o.gone).slice(0, 4) };
    };
    return {
      pools,
      mine: side(
        options.filter((o) => o.weight.us && !o.weight.them),
        (o) => o.weight.us,
        (o) => o.scrims.us,
      ),
      both: side(
        options.filter((o) => o.weight.us && o.weight.them),
        (o) => o.weight.us + o.weight.them,
        (o) => o.scrims.us + o.scrims.them,
      ),
      theirs: side(
        options.filter((o) => !o.weight.us && o.weight.them),
        (o) => o.weight.them,
        (o) => o.scrims.them,
      ),
      count: {
        us: options.filter((o) => o.weight.us && !o.gone).length,
        them: options.filter((o) => o.weight.them && !o.gone).length,
      },
    };
  }, [f, us, them, role, rules, at, state, game, best]);

  const tile = (o: Option, tone: "us" | "them" | "both") => {
    const fits = only === "winning" ? f.strength[o.champ] > WINNING : !only || has(log.champs[o.champ], only);
    return (
      <li key={o.champ} data-dim={!fits || undefined}>
        <Champ
          champ={log.champs[o.champ]}
          tone={tone}
          size={56}
          scrims={tone === "us" ? o.scrims.us : tone === "them" ? o.scrims.them : o.scrims.us + o.scrims.them}
          best={tone !== "them" && o.champ === best}
          there={game === state.now.no ? 1 : 0.12 + 0.88 * o.there ** 1.6}
        />
        <span>
          {log.champs[o.champ].name}
          {game !== state.now.no && <b>{pct(o.there)}</b>}
        </span>
      </li>
    );
  };
  const tiles = ({ open, more }: { open: Option[]; more: Option[] }, tone: "us" | "them" | "both") =>
    open.length ? (
      <ul>
        {open.map((o) => tile(o, tone))}
        {more.length > 0 && (
          <li className="more" title={more.map((o) => log.champs[o.champ].name).join(", ")}>
            +{more.length}
          </li>
        )}
      </ul>
    ) : (
      <p className="nothing">none</p>
    );
  const lost = (list: Option[]) =>
    list.length > 0 && (
      <span className="lost" aria-label="Gone">
        {list.map((o) => (
          <Champ key={o.champ} champ={log.champs[o.champ]} gone size={26} />
        ))}
      </span>
    );
  const name = (who: Who) => (
    <div className="lane-name" data-who={who}>
      <RoleIcon role={role} size={24} />
      <b>{player(world[who].pids[role])}</b>
      {pools[who].few ? (
        <span title="Too few stage games to know his pool, so this is what we expect">{seen(pools[who].games)}</span>
      ) : (
        <span data-low={count[who] <= LOW || undefined}>{count[who]} left</span>
      )}
    </div>
  );
  return (
    <section className="lane" aria-label={roleName[role]}>
      {name("us")}
      <div className="lane-pool" data-who="us">
        {tiles(mine, "us")}
        {lost(mine.lost)}
      </div>
      <div className="lane-pool" data-who="both">
        {tiles(both, "both")}
        {lost(both.lost)}
      </div>
      <div className="lane-pool" data-who="them">
        {tiles(theirs, "them")}
        {lost(theirs.lost)}
      </div>
      {name("them")}
    </section>
  );
}
