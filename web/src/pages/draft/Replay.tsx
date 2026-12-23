import { useMemo } from "react";
import { actor, type DraftGame, fromArchive, isDone, STEPS } from "../../engine/series";
import { useDesk } from "../../state";
import { day, pct } from "../../ui/bits";

/**
 * The draft that really happened, if we are standing in front of a real series and the feed recorded it, and whether the
 * board still follows it. `lost` says that the game was played but its draft order is not in the data.
 */
export function useScript(): { script: DraftGame | null; onScript: boolean; lost: boolean } {
  const { state, world } = useDesk();
  const g = state.now;
  const real = world.real?.games.find((x) => x.no === g.no);
  const script = useMemo(() => (real?.drafted ? fromArchive(real, world.us.id) : null), [real, world.us.id]);
  const onScript = script !== null && script.weFirst === g.weFirst && g.steps.every((c, i) => c === script.steps[i]);
  return { script, onScript, lost: real?.drafted === false };
}

/** VOD review: play the real draft one move at a time. Each move is scored against the forecast before it is shown. */
export function Replay({ script, onScript }: { script: DraftGame; onScript: boolean }) {
  const { state, send, world, rules, moments, short, name } = useDesk();
  const g = state.now;
  const step = g.steps.length;
  const calls = state.calls.filter((c) => STEPS[c.step].pick);
  const last = state.calls.at(-1)?.no === g.no ? state.calls.at(-1) : undefined;
  const wrongOrder = step === 0 && (script.weFirst !== g.weFirst || script.weBlue !== g.weBlue);
  const done = isDone(g);

  const advance = () => {
    if (wrongOrder) return send({ do: "order", weFirst: script.weFirst, weBlue: script.weBlue });
    const champ = script.steps[step];
    if (champ === null) return send({ do: "lock", champ });
    const who = actor(g, step);
    const p = STEPS[step].pick ? world.f.next(moments[who]).p : world.f.ban(moments[who], rules.bannedBy[who]);
    const rank = p.reduce((k, v) => k + (v > p[champ] ? 1 : 0), 1);
    send({ do: "lock", champ, call: { no: g.no, step, champ, rank, chance: p[champ] } });
  };

  return (
    <div className="vod">
      <span className="vod-tag">VOD</span>
      <p>
        {!onScript && !wrongOrder && "Off script. Undo to rejoin the real draft."}
        {(onScript || wrongOrder) && !last && `The real Game ${g.no} from ${day(world.real!)}`}
        {onScript && last && (
          <>
            <b data-who={actor(g, last.step)}>
              {short(world[actor(g, last.step)].id)} {STEPS[last.step].pick ? "locked" : "banned"} {name(last.champ)}
            </b>
            <em data-hit={last.rank <= 5 || undefined}>
              {last.rank <= 5 ? `Called it: #${last.rank}, ${pct(last.chance)}` : "Didn't see it coming"}
            </em>
          </>
        )}
      </p>
      {calls.length > 0 && (
        <span className="hits" title="Real picks that were in Undercut's top five">
          {calls.filter((c) => c.rank <= 5).length} of {calls.length} picks called
        </span>
      )}
      <button type="button" className="primary" disabled={(!onScript && !wrongOrder) || done} onClick={advance}>
        {done ? "Done" : STEPS[step].pick ? "Next pick" : "Next ban"} ▸
      </button>
    </div>
  );
}
