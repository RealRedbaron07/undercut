import { useMemo, useRef, useState } from "react";
import type { PickAdvice } from "../../engine/advice";
import { has, type Job, JOBS } from "../../engine/jobs";
import { ROLE_IDS, type Role } from "../../engine/log";
import { roleName, STEPS, type Who } from "../../engine/series";
import { useDesk } from "../../state";
import { Champ } from "../../ui/Champ";
import { RoleIcon } from "../../ui/Role";

const plain = (text: string) => text.toLowerCase().replace(/['. ]/g, "");

/** What is left, right now: only champions nobody has burned, banned or picked, the likeliest for this team first. */
export function Pool({ turn, best }: { turn: Who; best: PickAdvice[] }) {
  const { world, rules, send, state, moments } = useDesk();
  const { f, log } = world;
  const [typed, setTyped] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const picking = STEPS[state.now.steps.length].pick;

  const { list, frontline } = useMemo(() => {
    const who = picking ? moments[turn] : moments[turn === "us" ? "them" : "us"];
    const next = f.next(who);
    const open = log.champs.filter((c) => rules.open[c.id]);
    const plays = (c: number, r: Role) => f.fillShare[r][c] > 0.12 && f.book.fill[r][c] > 0.05;
    const chance = (c: number) => (role === null ? next.p[c] : next.by[role].p[c]);
    const shown = open
      .filter((c) => role === null || plays(c.id, role))
      .filter((c) => job === null || has(c, job))
      .filter((c) => plain(c.name).includes(plain(typed)))
      .sort((a, b) => chance(b.id) - chance(a.id) || a.name.localeCompare(b.name));
    const support = open.filter((c) => plays(c.id, 4) && (has(c, "tank") || has(c, "catcher"))).length;
    return { list: shown, frontline: support };
  }, [f, log, rules, moments, turn, picking, role, job, typed]);

  const lock = (champ: number) => {
    send({ do: "lock", champ });
    setTyped("");
    box.current?.focus();
  };
  return (
    <section className="pool">
      <header>
        <h2>
          What's left <span>{list.length}</span>
        </h2>
        <div className="chips" role="group" aria-label="Role">
          {ROLE_IDS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={role === r}
              aria-label={roleName[r]}
              onClick={() => setRole(role === r ? null : r)}
            >
              <RoleIcon role={r} size={20} />
            </button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Brings">
          {JOBS.map((j) => (
            <button
              key={j.id}
              type="button"
              title={j.what}
              aria-pressed={job === j.id}
              onClick={() => setJob(job === j.id ? null : j.id)}
            >
              {j.text}
            </button>
          ))}
        </div>
        {state.past.length > 1 && frontline < 6 && (
          <p className="alert">Only {frontline} tank or catcher supports left</p>
        )}
        <input
          ref={box}
          type="search"
          value={typed}
          placeholder="Search"
          aria-label="Search champions, Enter locks the first"
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && typed && list[0] && lock(list[0].id)}
        />
      </header>
      <ul>
        {list.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => lock(c.id)}>
              <Champ champ={c} size={56} best={best.some((b) => b.champ === c.id)} />
              <span>{c.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
