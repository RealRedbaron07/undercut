import { type ReactNode, useMemo } from "react";
import { answers, banList, bestRole, lastEnemyPick, type PickAdvice, WANTED } from "../../engine/advice";
import { tags } from "../../engine/explain";
import { topOf } from "../../engine/forecast";
import type { Role } from "../../engine/log";
import type { Who } from "../../engine/series";
import { useDesk } from "../../state";
import { pct } from "../../ui/bits";
import { Champ } from "../../ui/Champ";
import { RoleIcon } from "../../ui/Role";
import { Stars } from "../../ui/Star";

const SHOWN = 5;

/** Five cards for this turn: their likeliest move, or our best one. */
export function Advice({ turn, picking, best }: { turn: Who; picking: boolean; best: PickAdvice[] }) {
  if (turn === "them") return picking ? <TheirPick /> : <TheirBan />;
  return picking ? <OurPick best={best} /> : <OurBan />;
}

function Hand({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="hand">
      <h2>{title}</h2>
      <ol>{children}</ol>
    </section>
  );
}

/** A champion to tap. The face says who, the number how likely, the tags why. */
function Card({
  champ,
  role,
  figure,
  rating,
  tone,
  children,
}: {
  champ: number;
  role: Role;
  figure?: string;
  /** Stars, for our own picks. */
  rating?: number;
  tone: Who;
  children?: ReactNode;
}) {
  const { world, name, send } = useDesk();
  return (
    <li>
      <button
        type="button"
        className="card"
        data-who={tone}
        data-rated={rating !== undefined || undefined}
        onClick={() => send({ do: "lock", champ })}
      >
        <span className="card-face">
          <Champ champ={world.log.champs[champ]} tone={tone} size={96} />
          <RoleIcon role={role} size={22} />
        </span>
        <b>{name(champ)}</b>
        {figure && <strong>{figure}</strong>}
        {rating !== undefined && <Stars n={rating} />}
        <span className="card-tags">{children}</span>
      </button>
    </li>
  );
}
const Tag = ({ children }: { children: ReactNode }) => <em>{children}</em>;

function TheirPick() {
  const { world, moments, short } = useDesk();
  const { f, them } = world;
  const cards = useMemo(() => {
    const next = f.next(moments.them);
    return topOf(next.p, SHOWN).map((champ) => {
      const role = bestRole((r) => next.role[r] * next.by[r].p[champ]);
      return {
        champ,
        role,
        chance: next.p[champ],
        why: tags(f, moments.them, role, champ, next.by[role].clues, next.by[role].p),
      };
    });
  }, [f, moments]);
  return (
    <Hand title={`${short(them.id)} are looking at`}>
      {cards.map((c) => (
        <Card key={c.champ} champ={c.champ} role={c.role} tone="them" figure={pct(c.chance)}>
          {c.why.map((w) => (
            <Tag key={w}>{w}</Tag>
          ))}
        </Card>
      ))}
    </Hand>
  );
}

function TheirBan() {
  const { world, rules, moments, short, player } = useDesk();
  const { f, us, them } = world;
  const p = useMemo(() => f.ban(moments.them, rules.bannedBy.them), [f, moments, rules]);
  return (
    <Hand title={`${short(them.id)} are looking to ban`}>
      {topOf(p, SHOWN).map((champ) => {
        const role = bestRole((r) => f.fillShare[r][champ]);
        return (
          <Card key={champ} champ={champ} role={role} tone="them" figure={pct(p[champ])}>
            <Tag>{player(us.pids[role])}</Tag>
          </Card>
        );
      })}
    </Hand>
  );
}

function OurBan() {
  const { world, moments, short, name } = useDesk();
  const { f, them, log } = world;
  const list = useMemo(() => banList(f, moments.them, moments.us, SHOWN), [f, moments]);
  return (
    <Hand title={`Leave it open and ${short(them.id)} take it`}>
      {list.map((b) => (
        <Card key={b.champ} champ={b.champ} role={b.role} tone="them" figure={pct(b.chance)}>
          {b.why.map((w) => (
            <Tag key={w}>{w}</Tag>
          ))}
          <span className="then" title={`Ban it and they go to ${b.instead.map(name).join(" or ")}`}>
            If banned
            {b.instead.map((c) => (
              <Champ key={c} champ={log.champs[c]} size={28} />
            ))}
          </span>
        </Card>
      ))}
    </Hand>
  );
}

/** Our own decision, so it gets stars, not chances. */
function OurPick({ best }: { best: PickAdvice[] }) {
  const { short, state } = useDesk();
  const { them } = state;
  return (
    <>
      <Hand title="Your best picks">
        {best.map((c) => (
          <Card key={c.champ} champ={c.champ} role={c.role} tone="us" rating={c.stars}>
            {c.why.map((w) => (
              <Tag key={w}>{w}</Tag>
            ))}
            {c.fresh && !c.why.includes("Scrims") && <em className="fresh">Never on stage</em>}
            {c.series >= WANTED && (
              <em className="hot" title={`Leave it and ${short(them)} play it this series`}>
                {short(them)} want it {pct(c.series)}
              </em>
            )}
          </Card>
        ))}
      </Hand>
      <Into />
    </>
  );
}

/** "What do we have into this?" for the champion that just locked in on the other side. */
function Into() {
  const { state, world, rules, moments, name, player, send } = useDesk();
  const { f, us, log, history } = world;
  const enemy = useMemo(() => lastEnemyPick(f, state.now, moments.us), [f, state.now, moments]);
  const list = useMemo(
    () => (enemy ? answers(f, history, us, enemy.role, enemy.champ, rules.open, 4) : []),
    [enemy, f, history, us, rules.open],
  );
  if (!enemy || list.length === 0) return null;
  return (
    <section className="into">
      <h3>
        <Champ champ={log.champs[enemy.champ]} tone="them" size={34} /> Into {name(enemy.champ)}
        <small>{player(us.pids[enemy.role])}</small>
      </h3>
      <ul>
        {list.map(({ champ, games, record }) => (
          <li key={champ}>
            <button
              type="button"
              title={record.games ? `${record.wins}–${record.games - record.wins} into it in pro play` : undefined}
              onClick={() => send({ do: "lock", champ })}
            >
              <Champ champ={log.champs[champ]} size={44} />
              <span>
                <b>{name(champ)}</b>
                <small>
                  {games
                    ? `${games} ${games === 1 ? "game" : "games"} on it`
                    : f.habit(us.pids[enemy.role], enemy.role).scrims[champ] > 0
                      ? "Scrims"
                      : "never on stage"}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
