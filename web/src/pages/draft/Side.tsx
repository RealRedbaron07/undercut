import { ROLE_IDS, type Role } from "../../engine/log";
import { bansOf, picksOf, type Who } from "../../engine/series";
import { useDesk } from "../../state";
import { pct } from "../../ui/bits";
import { Champ } from "../../ui/Champ";
import { RoleIcon } from "../../ui/Role";

const FIVE = [0, 1, 2, 3, 4];

/** One team's column: bans on top, picks below with the player we think each is for, damage mix at the foot. */
export function Side({ who, turn }: { who: Who; turn: Who | null }) {
  const { state, send, world, short, player, name } = useDesk();
  const { f, log } = world;
  const g = state.now;
  const team = { ...world[who], plan: g.plan?.[who] };
  const picks = picksOf(g, who);
  const bans = bansOf(g, who);
  const guess = f.roles(picks, team);
  const roleOf = (i: number) =>
    (g.seats ? g.seats[who].indexOf(picks[i]) : guess[i].indexOf(Math.max(...guess[i]))) as Role;
  const upNext = turn === who && g.steps.length >= 6 ? picks.length : -1;
  const ad = f.physicalShare(picks);
  return (
    <section className="side" data-who={who} data-turn={turn === who || undefined} aria-label={short(team.id)}>
      <header>
        <h2>{short(team.id)}</h2>
        {(who === "us") === g.weFirst && <small>First pick</small>}
      </header>
      <ul className="side-bans" aria-label="Bans">
        {FIVE.map((i) => (
          <li key={i}>
            {bans[i] === undefined || bans[i] === null ? <i /> : <Champ champ={log.champs[bans[i]!]} gone size={38} />}
          </li>
        ))}
      </ul>
      <ol className="side-picks">
        {FIVE.map((i) => {
          if (picks[i] === undefined) return <li key={i} className="empty" data-next={upNext === i || undefined} />;
          const r = roleOf(i);
          return (
            <li key={i}>
              <Champ champ={log.champs[picks[i]]} tone={who} size={62} />
              <div>
                <b>{name(picks[i])}</b>
                {g.seats ? (
                  <span>
                    {r >= 0 && <RoleIcon role={r} size={16} />} {r >= 0 && player(team.pids[r])}
                  </span>
                ) : (
                  <label className="seat" title="Not right? Say who plays it">
                    <RoleIcon role={r} size={16} />
                    <select
                      aria-label={`Who plays ${name(picks[i])}`}
                      value={r}
                      onChange={(e) => send({ do: "plan", who, champ: picks[i], role: Number(e.target.value) as Role })}
                    >
                      {ROLE_IDS.map((q) => (
                        <option key={q} value={q}>
                          {player(team.pids[q])}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="damage" title="Damage type of this draft" data-off={picks.length < 2 || undefined}>
        <span>AD {pct(ad)}</span>
        <i style={{ ["--ad" as string]: ad }} data-warn={(picks.length > 2 && (ad > 0.75 || ad < 0.35)) || undefined} />
        <span>AP {pct(1 - ad)}</span>
      </div>
    </section>
  );
}
