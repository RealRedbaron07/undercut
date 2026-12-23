import { useCallback, useEffect, useRef, useState } from "react";
import { makeRound, type Round } from "../engine/drill";
import { bansOf, picksOf, type Who } from "../engine/series";
import { useDesk } from "../state";
import { day, pct } from "../ui/bits";
import { Champ } from "../ui/Champ";

const ROUNDS = 8;
const SECONDS = 30;

/** Thirty seconds, twenty or more champions gone. Coach against machine on real drafts. */
export function Drill() {
  const {
    world: { log },
    short,
    name,
  } = useDesk();
  const used = useRef(new Set<string>());
  const [round, setRound] = useState<Round | null>(null);
  /** The champion chosen, "late" when the clock ran out, or null while thinking. */
  const [answer, setAnswer] = useState<number | "late" | null>(null);
  const [score, setScore] = useState({ you: 0, model: 0, played: 0 });
  const [left, setLeft] = useState(SECONDS);

  const deal = useCallback(() => {
    setAnswer(null);
    setLeft(SECONDS);
    setRound(makeRound(log, Math.random, used.current));
  }, [log]);
  const say = useCallback(
    (c: number | "late") => {
      if (answer !== null || !round) return;
      setAnswer(c);
      setScore((s) => ({
        you: s.you + Number(c === round.truth),
        model: s.model + Number(round.model === round.truth),
        played: s.played + 1,
      }));
    },
    [answer, round],
  );
  useEffect(() => {
    if (!round || answer !== null) return;
    const timer = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(timer);
  }, [round, answer]);
  useEffect(() => {
    if (left <= 0) say("late");
  }, [left, say]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const option = document.querySelectorAll<HTMLButtonElement>(".drill .card")[Number(e.key) - 1];
      if (option) option.click();
      else if (e.key === "Enter") document.querySelector<HTMLButtonElement>(".drill .primary")?.click();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  if (!round)
    return (
      <section className="drill-start">
        <h1>30 seconds. 20 gone. What do they lock in?</h1>
        <p>Real drafts from 2026, stopped before a pick. Beat Undercut over eight.</p>
        <button type="button" className="primary big" onClick={deal}>
          Start the clock
        </button>
      </section>
    );

  const { shown, truth, model, options, world } = round;
  const over = score.played === ROUNDS && answer !== null;
  const verdict =
    score.you > score.model
      ? `You win ${score.you}–${score.model}`
      : score.you === score.model
        ? `Tied ${score.you}–${score.model}`
        : `Undercut wins ${score.model}–${score.you}`;
  const board = (who: Who) => (
    <div className="drill-team" data-who={who} data-turn={world[who].id === round.team || undefined}>
      <h2>{short(world[who].id)}</h2>
      <ul>
        {[0, 1, 2, 3, 4].map((i) => {
          const c = picksOf(shown, who)[i];
          return <li key={i}>{c === undefined ? <i /> : <Champ champ={log.champs[c]} tone={who} size={78} />}</li>;
        })}
      </ul>
      <ul className="drill-bans">
        {bansOf(shown, who).map((c, i) => c !== null && <Champ key={i} champ={log.champs[c]} gone size={30} />)}
      </ul>
    </div>
  );
  return (
    <section className="drill">
      <header>
        <p>
          {world.real!.event.split(" - ")[0]}, {day(world.real!)}, Game {shown.no}
        </p>
        <p className="tally">
          You <b>{score.you}</b> Undercut <b>{score.model}</b>
          <span>
            {Math.min(ROUNDS, score.played + (answer === null ? 1 : 0))}/{ROUNDS}
          </span>
        </p>
      </header>
      <div className="drill-board">
        {board("us")}
        <div className="drill-clock" data-late={left <= 8 || undefined} data-done={answer !== null || undefined}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="44" className="ring" />
            <circle
              cx="50"
              cy="50"
              r="44"
              className="ring-on"
              strokeDasharray={`${(276.5 * Math.max(0, left)) / SECONDS} 276.5`}
              transform="rotate(-90 50 50)"
            />
          </svg>
          <b role="timer">{Math.max(0, left)}</b>
          <span>{short(round.team)} pick</span>
        </div>
        {board("them")}
      </div>
      <ol className="options">
        {options.map((c) => (
          <li key={c}>
            <button
              type="button"
              className="card"
              disabled={answer !== null}
              data-state={answer === null ? undefined : c === truth ? "truth" : c === answer ? "miss" : "rest"}
              onClick={() => say(c)}
            >
              <span className="card-face">
                <Champ champ={log.champs[c]} size={112} />
              </span>
              <b>{name(c)}</b>
              <span className="card-tags">
                {answer !== null && c === answer && <em>You</em>}
                {answer !== null && c === model && <em>Undercut</em>}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {answer === null && (
        <section className="burned">
          <h2>{round.burned.length} gone</h2>
          {round.burned.map((c) => (
            <Champ key={c} champ={log.champs[c]} gone size={44} />
          ))}
        </section>
      )}
      {answer !== null && (
        <footer>
          <h1>
            {over
              ? verdict
              : answer === truth
                ? "Good call"
                : answer === "late"
                  ? "Out of time"
                  : `They locked ${name(truth)}`}
          </h1>
          <p>Undercut gave it {pct(round.chance)}.</p>
          <button
            type="button"
            className="primary big"
            onClick={() => {
              if (over) setScore({ you: 0, model: 0, played: 0 });
              deal();
            }}
          >
            {over ? "Go again" : "Next draft"}
          </button>
        </footer>
      )}
    </section>
  );
}
