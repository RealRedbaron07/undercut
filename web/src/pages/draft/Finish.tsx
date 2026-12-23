import type { Who } from "../../engine/series";
import { useDesk } from "../../state";

/** All ten picks are in. Say who won, and Fearless burns them for the rest of the series. */
export function Finish({ realWinner }: { realWinner: Who | null }) {
  const { state, send, world, short, go } = useDesk();
  const g = state.now;
  const won = (who: Who) => (
    <button type="button" data-who={who} onClick={() => send({ do: "finish", winner: who })}>
      {short(world[who].id)} win
      {realWinner === who && <small>as it happened</small>}
    </button>
  );
  if (g.winner)
    return (
      <section className="finish">
        <h2 data-who={g.winner}>{short(world[g.winner].id)} take the series</h2>
      </section>
    );
  return (
    <section className="finish">
      <h2>Who won Game {g.no}?</h2>
      <div className="finish-buttons">
        {won("us")}
        {won("them")}
      </div>
      <p>Ten champions burn, and a new stage sheet is ready.</p>
      <button type="button" className="quiet" onClick={() => go("sheet")}>
        See this game's sheet
      </button>
    </section>
  );
}
