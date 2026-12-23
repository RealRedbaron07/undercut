import { useMemo, useState } from "react";
import { answers, banList, proven } from "../engine/advice";
import { flip, topOf } from "../engine/forecast";
import { ROLE_IDS } from "../engine/log";
import { moment, picksOf, rules as rulesOf } from "../engine/series";
import { blank, useDesk } from "../state";
import { day, pct, Switch } from "../ui/bits";
import { Champ } from "../ui/Champ";
import { RoleIcon } from "../ui/Role";

/** A stable three-digit code per champion for this series, so a sheet caught on camera says nothing. */
function codes(n: number, seed: string): Map<number, string> {
  let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const next = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const pool = Array.from({ length: 900 }, (_, i) => String(100 + i));
  return new Map(Array.from({ length: n }, (_, c) => [c, pool.splice(Math.floor(next() * pool.length), 1)[0]]));
}

/** The one thing a coach may take on stage: a sheet of paper, redone after every game from what is left. */
export function Sheet() {
  const { state, world, short, name, player } = useDesk();
  const { f, us, them, history, real, log } = world;
  const [safe, setSafe] = useState(false);
  const { no, weFirst, weBlue } = state.now;
  const start = useMemo(() => blank(no, weFirst, weBlue), [no, weFirst, weBlue]);
  const legal = useMemo(() => rulesOf(f.n, state.past, start), [f.n, state.past, start]);
  const seen = useMemo(() => moment(start, legal, us, them, "us"), [start, legal, us, them]);
  const bans = useMemo(() => banList(f, flip(seen), seen, 6), [f, seen]);
  const likely = useMemo(
    () =>
      ROLE_IDS.map((r) => {
        const all = f.before(them.pids[r], r, legal.unburned, legal.rebanned, no);
        const p = all.map((v, c) => (proven(f, them.pids[r], r, c) ? v : 0));
        return { r, top: topOf(p, 5).map((c) => ({ c, p: p[c] })) };
      }),
    [f, them, legal, no],
  );
  const replies = useMemo(
    () =>
      likely
        .map(({ r, top }) => ({
          r,
          enemy: top[0],
          list: answers(f, history, us, r, top[0].c, legal.open, 3),
        }))
        .sort((a, b) => b.enemy.p - a.enemy.p),
    [likely, f, history, us, legal],
  );
  const code = useMemo(() => codes(f.n, `${state.moment}-${us.id}-${them.id}`), [f.n, state.moment, us.id, them.id]);
  const burned = state.past.flatMap((g) => [...picksOf(g, "us"), ...picksOf(g, "them")]);
  const used = [
    ...new Set([
      ...bans.flatMap((b) => [b.champ, ...b.instead]),
      ...likely.flatMap((l) => l.top.map((t) => t.c)),
      ...replies.flatMap((x) => x.list.map((a) => a.champ)),
    ]),
  ].sort((a, b) => name(a).localeCompare(name(b)));

  /** A face with its name, or just a number when the camera is around. */
  const face = (c: number, size: number, under?: string, best = false, why?: string) => (
    <span className="face" key={c}>
      {safe ? (
        <strong style={{ ["--s" as string]: `${size}px` }}>{code.get(c)}</strong>
      ) : (
        <Champ champ={log.champs[c]} size={size} best={best} />
      )}
      <span>
        {!safe && <b>{name(c)}</b>} {under && <small>{under}</small>}
        {!safe && why && <small className="why">{why}</small>}
      </span>
    </span>
  );

  return (
    <>
      <div className="page-head no-print">
        <h1>
          Stage sheet <span>Game {no}</span>
        </h1>
        <div className="tools">
          <Switch
            label="Faces or codes"
            value={safe ? 1 : 0}
            onChange={(v) => setSafe(v === 1)}
            options={[
              { value: 0, text: "Portraits" },
              { value: 1, text: "Camera-safe" },
            ]}
          />
          <button type="button" className="primary" onClick={() => print()}>
            Print
          </button>
        </div>
      </div>
      <article className="paper" data-safe={safe || undefined}>
        <header>
          <b>
            Game {no}
            {!safe && ` v ${short(them.id)}`}
          </b>
          {!safe && (
            <span>
              {weFirst ? short(us.id) : short(them.id)} first pick
              {real && `, ${day(real)}`}
            </span>
          )}
        </header>
        <section>
          <h2>
            Ban <small>chance they pick it if it's open</small>
          </h2>
          <div className="faces bans">{bans.map((b) => face(b.champ, 64, pct(b.chance), false, b.why[0]))}</div>
        </section>
        <section>
          <h2>
            They play <small>most likely first</small>
          </h2>
          <ul className="paper-roles">
            {likely.map(({ r, top }) => (
              <li key={r}>
                <span>
                  <RoleIcon role={r} size={20} />
                  {!safe && player(them.pids[r])}
                </span>
                <div className="faces">{top.map((t) => face(t.c, 44, pct(t.p)))}</div>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2>If they pick, we answer</h2>
          <ul className="paper-answers">
            {replies.map(({ r, enemy, list }) => (
              <li key={r}>
                {face(enemy.c, 44)}
                <i>▸</i>
                <div className="faces">{list.map((a, i) => face(a.champ, 44, undefined, i === 0))}</div>
              </li>
            ))}
          </ul>
        </section>
        {burned.length > 0 && !safe && (
          <section>
            <h2>Gone</h2>
            <div className="faces tiny">
              {burned.map((c) => (
                <Champ key={c} champ={log.champs[c]} gone size={26} />
              ))}
            </div>
          </section>
        )}
      </article>
      {safe && (
        <article className="paper key">
          <header>
            <b>Key</b>
            <span>Stays backstage</span>
          </header>
          <ul>
            {used.map((c) => (
              <li key={c}>
                <b>{code.get(c)}</b> {name(c)}
              </li>
            ))}
          </ul>
        </article>
      )}
    </>
  );
}
