import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { decode, decodeElsewhere, type Log, type RawLog } from "./engine/log";
import { rules, table } from "./engine/series";
import { Draft } from "./pages/draft/Draft";
import { Drill } from "./pages/Drill";
import { Left } from "./pages/Left";
import { Proof } from "./pages/Proof";
import { Scout } from "./pages/Scout";
import { Sheet } from "./pages/Sheet";
import {
  buildWorld,
  CLOUD9,
  type Desk,
  DeskContext,
  deriveAhead,
  type Evidence,
  LYON,
  meetings,
  reduce,
  standBefore,
  type State,
  type Tab,
} from "./state";
import { findArt } from "./ui/art";
import { EvidenceSheet } from "./ui/EvidenceSheet";
import { Header, TABS } from "./ui/Header";
import { SeriesStrip } from "./ui/Series";

/** A reload in the middle of a series must not lose it. One browser, one series; private windows simply start fresh. */
const SAVED = "undercut-series-2";
const SCRIMS = "undercut-scrims";

function restoreScrims(): string {
  try {
    return localStorage.getItem(SCRIMS) ?? "";
  } catch {
    return "";
  }
}

function rememberScrims(text: string): void {
  try {
    if (text) localStorage.setItem(SCRIMS, text);
    else localStorage.removeItem(SCRIMS);
  } catch {
    /* storage is off: keep going without it */
  }
}

function restore(log: Log): State | null {
  try {
    const s = JSON.parse(localStorage.getItem(SAVED) ?? "null") as State | null;
    const known =
      s &&
      log.teams.has(s.us) &&
      log.teams.has(s.them) &&
      (s.moment === "now" || log.series.some((x) => x.id === s.moment)) &&
      Array.isArray(s.past) &&
      Array.isArray(s.now?.steps);
    return known ? { ...s, bot: false } : null;
  } catch {
    return null;
  }
}
const remember = (s: State) => {
  try {
    localStorage.setItem(SAVED, JSON.stringify(s));
  } catch {
    /* storage is off: keep going without it */
  }
};

const tabFromHash = (): Tab => {
  const hash = location.hash.slice(1);
  return hash === "proof" ? "proof" : (TABS.find((t) => t.id === hash)?.id ?? "left");
};

export function App() {
  const [log, setLog] = useState<Log | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const drafts = fetch("./data/drafts.json").then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<RawLog>;
    });
    const elsewhere = fetch("./data/elsewhere.bin").then((r) => (r.ok ? r.arrayBuffer() : null));
    Promise.all([drafts, elsewhere, findArt()])
      .then(([raw, more]) => setLog(decode(raw, decodeElsewhere(more))))
      .catch(() => setError(true));
  }, []);
  if (error)
    return (
      <main className="blocked">
        <h1>The draft history is missing</h1>
        <p>
          Run <code>make data</code> to build it from your clone of the GRID starter repository, then reload this page.
        </p>
      </main>
    );
  if (!log)
    return (
      <main className="blocked">
        <p>Reading 21,000 drafts</p>
      </main>
    );
  return <Room log={log} />;
}

function Room({ log }: { log: Log }) {
  const [state, send] = useReducer(reduce, null, (): State => {
    const saved = restore(log);
    if (saved) return saved;
    // Open in the middle of a tied series, where the question gets hard.
    const last = meetings(log, CLOUD9, LYON)[0];
    return {
      us: CLOUD9,
      them: LYON,
      moment: last.id,
      bestOf: last.bestOf,
      bot: false,
      calls: [],
      ...standBefore(last, CLOUD9, 3),
    };
  });
  const [scrimText, setScrimText] = useState(restoreScrims);
  const saveScrims = useCallback((text: string) => {
    rememberScrims(text);
    setScrimText(text);
  }, []);
  useEffect(() => remember(state), [state]);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const top = useRef<HTMLElement>(null);

  useEffect(() => {
    const back = () => setTab(tabFromHash());
    addEventListener("hashchange", back);
    return () => removeEventListener("hashchange", back);
  }, []);
  const go = useCallback((t: Tab) => {
    location.hash = t;
    setTab(t);
    top.current?.scrollIntoView();
  }, []);

  const world = useMemo(
    () => buildWorld(log, state.us, state.them, state.moment, scrimText),
    [log, state.us, state.them, state.moment, scrimText],
  );
  const legal = useMemo(() => rules(log.champs.length, state.past, state.now), [log, state.past, state.now]);
  const moments = useMemo(() => table(state.now, legal, world.us, world.them), [state.now, legal, world]);
  const { past, now, bestOf } = state;
  const ahead = useMemo(() => deriveAhead(world, { past, now, bestOf }), [world, past, now, bestOf]);
  const desk: Desk = {
    state,
    send,
    world,
    rules: legal,
    moments,
    scrimText,
    saveScrims,
    ahead,
    go,
    show: setEvidence,
    name: (c) => log.champs[c].name,
    short: (t) => log.teams.get(t)?.short ?? "?",
    player: (p) => (log.players.get(p) ?? "Unknown").trim(),
  };

  const series = tab !== "drill" && tab !== "proof";
  return (
    <DeskContext value={desk}>
      <Header tab={tab} />
      {series && <SeriesStrip />}
      <main className={`page page-${tab}`} ref={top}>
        {tab === "left" && <Left />}
        {tab === "scout" && <Scout />}
        {tab === "draft" && <Draft />}
        {tab === "sheet" && <Sheet />}
        {tab === "drill" && <Drill />}
        {tab === "proof" && <Proof />}
      </main>
      <footer className="small-print">
        <a href="#proof">Can you trust it?</a>
        <p>
          Match data by GRID for Sky's The Limit 2026, and by Oracle's Elixir for every other league. Not endorsed by
          Cloud9, JetBrains, GRID, Oracle's Elixir or Riot Games. Undercut isn't endorsed by Riot Games and doesn't
          reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games
          properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games,
          Inc.
        </p>
      </footer>
      <EvidenceSheet evidence={evidence} close={() => setEvidence(null)} />
    </DeskContext>
  );
}
