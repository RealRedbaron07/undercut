import { useMemo } from "react";
import { meetings, standBefore, type Tab, useDesk } from "../state";
import { day } from "./bits";

export const TABS: { id: Tab; text: string }[] = [
  { id: "left", text: "What's left" },
  { id: "scout", text: "Scout" },
  { id: "draft", text: "Draft" },
  { id: "sheet", text: "Stage sheet" },
  { id: "drill", text: "Drill" },
];

export function Header({ tab }: { tab: Tab }) {
  return (
    <header className="top">
      <a className="mark" href="#left">
        <svg viewBox="0 0 46 46" aria-hidden="true">
          <path d="M0 0h40L0 40z" fill="var(--us)" />
          <path d="M46 6v40H6z" fill="var(--them)" />
        </svg>
        Undercut
      </a>
      <nav aria-label="Sections">
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} aria-current={t.id === tab ? "page" : undefined}>
            {t.text}
          </a>
        ))}
      </nav>
      <Matchup />
    </header>
  );
}

/** Who plays whom, and from which day we are looking. */
function Matchup() {
  const { state, send, world } = useDesk();
  const { log } = world;
  const teams = useMemo(() => {
    const last = new Map<string, { date: number; league: number }>();
    for (const s of log.series)
      for (const t of [s.games[0].blue, s.games[0].red]) last.set(t, { date: s.date, league: s.league });
    return [...last]
      .filter(([, v]) => v.date > Date.UTC(2026, 0, 1))
      .map(([id, v]) => ({ id, league: v.league, name: log.teams.get(id)!.name }))
      .sort((a, b) => a.league - b.league || a.name.localeCompare(b.name));
  }, [log]);
  const met = useMemo(() => meetings(log, state.us, state.them), [log, state.us, state.them]);
  const open = (us: string, them: string, moment?: string) => {
    if (us === them) return;
    const list = meetings(log, us, them);
    const s = moment === "now" ? undefined : (list.find((x) => x.id === moment) ?? list[0]);
    send({ do: "match", us, them, moment: s?.id ?? "now", bestOf: s ? Math.max(3, s.bestOf) : 5 });
    if (s && s.games.length > 1) send({ do: "load", ...standBefore(s, us, Math.min(3, s.games.length)) });
  };
  const pick = (value: string, onChange: (v: string) => void, label: string, avoid: string) => (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {log.leagues.map((l, i) => {
        const list = teams.filter((t) => t.league === i && t.id !== avoid);
        if (!list.length) return null;
        return (
          <optgroup key={l} label={l === "NA" ? "LCS" : l}>
            {list.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
  return (
    <div className="match" aria-label="Match-up">
      <span data-who="us">{pick(state.us, (v) => open(v, state.them), "Your team", state.them)}</span>
      <em>v</em>
      <span data-who="them">{pick(state.them, (v) => open(state.us, v), "Opponent", state.us)}</span>
      <select value={state.moment} aria-label="Series" onChange={(e) => open(state.us, state.them, e.target.value)}>
        <option value="now">Next series</option>
        {met.map((s) => (
          <option key={s.id} value={s.id}>
            {day(s)}
          </option>
        ))}
      </select>
    </div>
  );
}
