import { useState } from "react";

const W = 640,
  H = 320,
  L = 54,
  R = 150,
  T = 16,
  B = 40;

export interface Line {
  name: string;
  tone: "a" | "b" | "c";
  values: number[];
}

/** Heights for the labels at the line ends, pushed apart until none sits on another. */
function spread(ys: number[], gap: number): number[] {
  const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b]),
    at = [...ys];
  for (let pass = 0; pass < 20; pass++)
    for (let k = 1; k < order.length; k++) {
      const [up, down] = [order[k - 1], order[k]],
        lack = gap - (at[down] - at[up]);
      if (lack > 0) {
        at[up] -= lack / 2;
        at[down] += lack / 2;
      }
    }
  return at;
}

/** Lines over the stages of a series, labelled at their ends, with one tooltip for the column under the pointer. */
export function StageLines({
  lines,
  stages,
  notes,
  ticks = [0, 25, 50, 75, 100],
  unit = "%",
  split,
  caption,
}: {
  lines: Line[];
  stages: string[];
  notes?: string[];
  ticks?: number[];
  unit?: string;
  split?: { at: number; left: string; right: string };
  caption: string;
}) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(ticks.at(-1)!, ...lines.flatMap((l) => l.values)),
    step = (W - L - R) / (stages.length - 1),
    low = split ? B + 18 : B;
  const x = (i: number) => L + i * step,
    y = (v: number) => T + ((top - v) * (H - T - low)) / top;
  const middle = split ? x(split.at - 0.5) : 0;
  const ends = spread(
    lines.map((l) => y(l.values.at(-1)!)),
    44,
  );
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption} onMouseLeave={() => setAt(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end">
              {v}
              {unit}
            </text>
          </g>
        ))}
        {stages.map((t, i) => (
          <text key={i} x={x(i)} y={H - low + 22} textAnchor="middle">
            {t}
          </text>
        ))}
        {split && (
          <>
            <line x1={middle} x2={middle} y1={T} y2={H - 6} className="split" />
            <text x={(L + middle) / 2} y={H - 10} textAnchor="middle" className="group">
              {split.left}
            </text>
            <text x={(middle + W - R) / 2} y={H - 10} textAnchor="middle" className="group">
              {split.right}
            </text>
          </>
        )}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - low} className="cross" />}
        {lines.map((l, k) => (
          <g key={l.name} data-tone={l.tone}>
            <polyline points={l.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
            {l.values.map((v, i) => (
              <circle key={i} cx={x(i)} cy={y(v)} r={at === i ? 6 : 4.5} />
            ))}
            <text className="end" x={x(stages.length - 1) + 14} y={ends[k] - 2}>
              <tspan className="big">
                {Math.round(l.values.at(-1)!)}
                {unit}
              </tspan>
              <tspan x={x(stages.length - 1) + 14} dy="18">
                {l.name}
              </tspan>
            </text>
          </g>
        ))}
        {stages.map((_, i) => (
          <rect
            key={i}
            x={x(i) - step / 2}
            y={T}
            width={step}
            height={H - T - low}
            fill="transparent"
            onMouseEnter={() => setAt(i)}
          />
        ))}
      </svg>
      {at !== null && (
        <div className="tip" style={{ left: `${(100 * x(at)) / W}%` }}>
          <b>{split ? `${at < split.at ? split.left : split.right}, ${stages[at].toLowerCase()}` : stages[at]}</b>
          {lines.map((l) => (
            <span key={l.name} data-tone={l.tone}>
              <i />
              {l.name} {l.values[at].toFixed(0)}
              {unit}
            </span>
          ))}
          {notes && <small>{notes[at]}</small>}
        </div>
      )}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

/** Said against happened. On the diagonal means the odds can be taken at face value. */
export function Reliability({ bins, caption }: { bins: [number, number, number][]; caption: string }) {
  const [at, setAt] = useState<number | null>(null);
  const E = 26,
    D = 46;
  const p = (v: number) => L + (v * (W - L - E)) / 100,
    q = (v: number) => H - D - (v * (H - D - E)) / 100;
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption}>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - E} y1={q(v)} y2={q(v)} className="grid" />
            <text x={L - 8} y={q(v) + 4} textAnchor="end">
              {v}%
            </text>
            <text x={p(v)} y={H - D + 18} textAnchor="middle">
              {v}%
            </text>
          </g>
        ))}
        <line x1={p(0)} y1={q(0)} x2={p(100)} y2={q(100)} className="ideal" />
        <text x={(p(0) + p(100)) / 2} y={H - 6} textAnchor="middle">
          Undercut said
        </text>
        <text x={4} y={13}>
          It happened
        </text>
        <g data-tone="a">
          {bins.map(([said, was], i) => (
            <circle
              key={i}
              cx={p(said)}
              cy={q(was)}
              r={at === i ? 8 : 6}
              onMouseEnter={() => setAt(i)}
              onMouseLeave={() => setAt(null)}
            />
          ))}
        </g>
      </svg>
      {at !== null && (
        <div className="tip" style={{ left: `${(100 * p(bins[at][0])) / W}%` }}>
          <b>Said {bins[at][0].toFixed(0)}%</b>
          <span>happened {bins[at][1].toFixed(0)}%</span>
          <small>{bins[at][2].toLocaleString("en")} cases</small>
        </div>
      )}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export interface Bar {
  name: string;
  value: number;
  /** Nothing hidden: what the others are measured against. */
  whole?: boolean;
}

/** The same forecast with one kind of evidence hidden at a time. What the bar loses is what that evidence was worth. */
export function Hidden({ groups, caption }: { groups: { title?: string; rows: Bar[] }[]; caption: string }) {
  const top = Math.max(...groups.flatMap((g) => g.rows.map((r) => r.value)));
  return (
    <figure className="chart hidden-one">
      {groups.map((g, i) => {
        const whole = g.rows.find((r) => r.whole)!.value;
        return (
          <div key={i}>
            {g.title && <h3>{g.title}</h3>}
            <ul>
              {g.rows.map((r) => (
                <li key={r.name} data-whole={r.whole || undefined}>
                  <span>{r.name}</span>
                  <span className="bar">
                    {!r.whole && <i className="lost" style={{ width: `${(100 * whole) / top}%` }} />}
                    <i style={{ width: `${(100 * r.value) / top}%` }} />
                  </span>
                  <b>{Math.round(r.value)}%</b>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
