import { picksOf, type Who } from "../engine/series";
import { finished, standBefore, useDesk } from "../state";
import { pct } from "./bits";
import { Champ } from "./Champ";

/** The whole series on one line: what each game burned, where we are, and how likely the rest is to be played. */
export function SeriesStrip() {
  const { state, send, world, ahead, short } = useDesk();
  const { log, real } = world;
  const over = finished(state);
  const won = (who: Who) => over.filter((g) => g.winner === who).length;
  const games = Array.from({ length: state.bestOf }, (_, i) => i + 1);
  const jump = (no: number) =>
    real && real.games.length >= no && send({ do: "load", ...standBefore(real, state.us, no) });
  return (
    <section className="strip" aria-label="Series">
      <p className="score">
        <b data-who="us">{short(state.us)}</b>
        <strong>
          {won("us")}–{won("them")}
        </strong>
        <b data-who="them">{short(state.them)}</b>
      </p>
      <ol style={{ ["--games" as string]: state.bestOf }}>
        {games.map((no) => {
          const done = over.find((g) => g.no === no);
          const next = ahead.find((a) => a.game === no);
          const now = no === state.now.no && !done;
          const known = real !== null && real.games.length >= no;
          return (
            <li key={no} data-state={done ? "done" : now ? "now" : "later"}>
              <button
                type="button"
                disabled={!known || now}
                onClick={() => jump(no)}
                title={known ? `Go back to Game ${no}` : undefined}
              >
                <span>
                  Game {no}
                  {done && <em data-who={done.winner ?? undefined}>{short(world[done.winner ?? "us"].id)} win</em>}
                  {now && <em>next</em>}
                  {!done && !now && next && !state.now.winner && (
                    <em>{next.played > 0.995 ? "certain" : `${pct(next.played)} likely`}</em>
                  )}
                </span>
                {done && (
                  <span className="minis">
                    {(["us", "them"] as const).map((who) => (
                      <span key={who}>
                        {picksOf(done, who).map((c) => (
                          <Champ key={c} champ={log.champs[c]} gone size={24} />
                        ))}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
