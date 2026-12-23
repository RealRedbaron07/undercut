import { useEffect, useRef } from "react";
import { type Evidence, useDesk } from "../state";
import { day } from "./bits";

/** The games behind a claim. Every number in the app can be traced back to this list. */
export function EvidenceSheet({ evidence, close }: { evidence: Evidence | null; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { short } = useDesk();
  useEffect(() => {
    if (evidence) ref.current?.showModal();
    else ref.current?.close();
  }, [evidence]);
  return (
    <dialog
      ref={ref}
      className="evidence"
      onClose={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      {evidence && (
        <div className="evidence-body">
          <div className="evidence-head">
            <h2>{evidence.title}</h2>
            <button type="button" onClick={close}>
              Close
            </button>
          </div>
          <p>
            {evidence.lines.length} {evidence.lines.length === 1 ? "game" : "games"}, newest first
          </p>
          <ul>
            {evidence.lines
              .slice()
              .reverse()
              .map(({ series, gameNo, note }, i) => {
                const g = series.games.find((x) => x.no === gameNo) ?? series.games[0];
                return (
                  <li key={i}>
                    <span>{day(series)}</span>
                    <b>
                      {short(g.blue)} v {short(g.red)}
                    </b>
                    <span>
                      Game {g.no}, {short(g.blueWon ? g.blue : g.red)} won
                    </span>
                    {note && <em>{note}</em>}
                  </li>
                );
              })}
          </ul>
        </div>
      )}
    </dialog>
  );
}
