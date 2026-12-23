import { useEffect, useMemo, useRef, useState } from "react";
import { parseScrims, type Problem } from "../engine/scrims";
import { useDesk } from "../state";

const PLACEHOLDER = `2026-10-01, Loki, Vex
2026-10-01, Blaber, j4, 3
Vulcan, Bard`;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function field(problem: Problem, wanted: number): string {
  const columns = problem.text.split(/[,;\t]/).map((part) => part.trim());
  return columns[wanted + Number(ISO_DATE.test(columns[0] ?? ""))] ?? "";
}

function reason(problem: Problem): string {
  if (problem.why === "columns") return "write player, champion, games";
  if (problem.why === "date") return "write the date as 2026-10-01";
  if (problem.why === "player") return `no player called "${field(problem, 0)}" in these two teams`;
  const champion = field(problem, 1);
  return `no champion called "${champion}"${problem.guess ? `. ${problem.guess}?` : ""}`;
}

/** Local-only paste editor for the champions players have practised. */
export function ScrimsDialog({
  open,
  close,
  value,
  save,
}: {
  open: boolean;
  close: () => void;
  value: string;
  save: (text: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const { world } = useDesk();
  const parsed = useMemo(() => parseScrims(draft, world.log, [world.us, world.them], world.now), [draft, world]);
  const future = parsed.picks.filter((pick) => pick.date > world.now).length;

  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog?.open) {
      setDraft(value);
      dialog?.showModal();
    } else if (!open && dialog?.open) dialog.close();
  }, [open, value]);

  return (
    <dialog
      ref={ref}
      className="scrims-dialog"
      onClose={close}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
    >
      <form
        className="scrims-body"
        onSubmit={(event) => {
          event.preventDefault();
          save(draft);
          close();
        }}
      >
        <h2>Scrim picks</h2>
        <label className="scrims-label" htmlFor="scrims-text">
          Paste one champion per line
        </label>
        <textarea
          id="scrims-text"
          value={draft}
          placeholder={PLACEHOLDER}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="scrims-feedback" aria-live="polite">
          <p>
            {parsed.picks.length} {parsed.picks.length === 1 ? "line" : "lines"} understood
          </p>
          {future > 0 && (
            <p>
              {future} {future === 1 ? "line is" : "lines are"} dated after this match and do not count yet
            </p>
          )}
          {parsed.problems.length > 0 && (
            <ul>
              {parsed.problems.map((problem) => (
                <li key={`${problem.line}-${problem.text}`}>
                  Line {problem.line}: {reason(problem)}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="scrims-actions">
          <button
            type="button"
            onClick={() => {
              setDraft("");
              save("");
              close();
            }}
          >
            Clear
          </button>
          <button type="submit" className="primary">
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
