import { useEffect, useMemo, useState } from "react";
import { topOf } from "../../engine/forecast";
import { pickList } from "../../engine/advice";
import { odds } from "../../engine/odds";
import { actor, isDone, picksOf, STEPS, type Who } from "../../engine/series";
import { scoreOf, useDesk, useTable } from "../../state";
import { pct } from "../../ui/bits";
import { Advice } from "./Advice";
import { Finish } from "./Finish";
import { Pool } from "./Pool";
import { Replay, useScript } from "./Replay";
import { Side } from "./Side";

const SECONDS = 30;

/** Champ select, with the opponent's next move and what is left in the middle. */
export function Draft() {
  const { state, send, world, short } = useDesk();
  const g = state.now;
  const step = g.steps.length;
  const turn: Who | null = isDone(g) ? null : actor(g, step);
  const picking = turn !== null && STEPS[step].pick;
  const { script, onScript, lost } = useScript();
  useOpponent(turn, picking);
  const ours = turn === "us" && picking;
  const table = useTable();
  const best = useMemo(() => (ours ? pickList(table, 5) : []), [ours, table]);

  return (
    <>
      <div className="page-head">
        <h1>
          Game {g.no}{" "}
          {turn ? (
            <span data-who={turn}>
              {short(world[turn].id)} {picking ? "pick" : "ban"}
            </span>
          ) : (
            <span>draft done</span>
          )}
        </h1>
        {turn && state.bot && <Clock key={step} />}
        <div className="tools">
          {step === 0 && <Order />}
          {turn && !picking && step > 0 && (
            <button type="button" className="quiet" onClick={() => send({ do: "lock", champ: null })}>
              No ban
            </button>
          )}
          <button type="button" aria-pressed={state.bot} onClick={() => send({ do: "bot", on: !state.bot })}>
            Mock draft v {short(world.them.id)}
          </button>
          <button type="button" disabled={step === 0 && state.past.length === 0} onClick={() => send({ do: "undo" })}>
            Undo
          </button>
        </div>
      </div>
      <div className="board">
        <Side who="us" turn={turn} />
        <div className="desk">
          <Edge />
          {script && !state.bot && <Replay script={script} onScript={onScript} />}
          {lost && !state.bot && step === 0 && (
            <p className="vod">
              <span className="vod-tag">VOD</span> No draft order in the feed for this game, so there is nothing to
              replay.
            </p>
          )}
          {turn ? (
            <>
              <Advice turn={turn} picking={picking} best={best} />
              <Pool turn={turn} best={best} />
            </>
          ) : (
            <Finish realWinner={onScript && !state.bot ? script!.winner : null} />
          )}
        </div>
        <Side who="them" turn={turn} />
      </div>
    </>
  );
}

/** Who picks first, and who is on blue side. Two separate choices since 2026. */
function Order() {
  const { state, send, world, short } = useDesk();
  const g = state.now;
  const who = (us: boolean) => short(us ? world.us.id : world.them.id);
  return (
    <>
      <button type="button" onClick={() => send({ do: "order", weFirst: !g.weFirst })}>
        First pick: <b>{who(g.weFirst)}</b>
      </button>
      <button type="button" onClick={() => send({ do: "order", weBlue: !g.weBlue })}>
        Blue side: <b>{who(g.weBlue)}</b>
      </button>
    </>
  );
}

/** Thirty seconds a turn, as on stage. It turns red, and that is all: practice should not lock in for you. */
function Clock() {
  const [left, setLeft] = useState(SECONDS);
  useEffect(() => {
    const timer = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="clock" data-late={left <= 8 || undefined} role="timer">
      {left}
    </p>
  );
}

/** Win odds as one bar. */
function Edge() {
  const { state, world, short } = useDesk();
  const g = state.now;
  const now = odds(
    world.f,
    world.us.id,
    world.them.id,
    g.weBlue,
    scoreOf(state),
    picksOf(g, "us"),
    picksOf(g, "them"),
  ).now;
  return (
    <div className="edge" title="Win odds: team strength, side, series score and draft">
      <b data-who="us">
        {short(world.us.id)} {pct(now)}
      </b>
      <span>
        <i style={{ width: `${100 * now}%` }} />
      </span>
      <b data-who="them">
        {pct(1 - now)} {short(world.them.id)}
      </b>
    </div>
  );
}

/** Mock draft: Undercut drafts for the opponent, sampling its own forecast. It plays like them, not perfectly. */
function useOpponent(turn: Who | null, picking: boolean) {
  const { state, send, world, rules, moments } = useDesk();
  const { f } = world;
  const step = state.now.steps.length;
  useEffect(() => {
    if (!state.bot || turn !== "them") return;
    const p = picking ? f.next(moments.them).p : f.ban(moments.them, rules.bannedBy.them);
    const best = topOf(p, 8);
    let left = Math.random() * best.reduce((s, c) => s + p[c], 0);
    const champ = best.find((c) => (left -= p[c]) <= 0) ?? best[0];
    const timer = setTimeout(() => send({ do: "lock", champ }), 1100);
    return () => clearTimeout(timer);
  }, [state.bot, turn, step, picking, f, moments, rules, send]);
}
