import { type ReactNode, useEffect, useRef, useState } from "react";
import { GRID } from "../engine/paths";
import { maps } from "./art";

/** Colour ramps: transparent where nobody goes, white-hot where a player lives. */
const RAMP = {
  us: [
    [20, 120, 255],
    [90, 200, 255],
    [255, 255, 255],
  ],
  them: [
    [230, 40, 60],
    [255, 150, 60],
    [255, 245, 200],
  ],
} as const;

/** The Rift with a heat picture on top. Children are placed with <At>. */
export function Rift({
  heat,
  tone = "them",
  children,
}: {
  heat?: Float64Array;
  tone?: "us" | "them";
  children?: ReactNode;
}) {
  const [source, setSource] = useState(0);
  const picture = maps()[source];
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(GRID, GRID);
    const top = heat ? Math.max(...heat) : 0;
    if (heat && top > 0)
      heat.forEach((v, i) => {
        const x = Math.min(1, (v / top) ** 0.55);
        const at = x * 2;
        const [a, b] = at < 1 ? [RAMP[tone][0], RAMP[tone][1]] : [RAMP[tone][1], RAMP[tone][2]];
        const k = at < 1 ? at : at - 1;
        for (let c = 0; c < 3; c++) img.data[4 * i + c] = a[c] + (b[c] - a[c]) * k;
        img.data[4 * i + 3] = 235 * Math.min(1, Math.max(0, (x - 0.12) / 0.5));
      });
    ctx.putImageData(img, 0, 0);
  }, [heat, tone]);
  return (
    <div className="rift">
      {picture ? (
        <img src={picture} alt="Summoner's Rift" draggable={false} onError={() => setSource((n) => n + 1)} />
      ) : (
        <Drawn />
      )}
      <canvas ref={canvas} width={GRID} height={GRID} aria-hidden="true" />
      {children}
    </div>
  );
}

/** Pins something to the map. x and y run from 0 to 1, from the blue base in the bottom left. */
export function At({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="at" style={{ left: `${100 * x}%`, bottom: `${100 * y}%` }}>
      {children}
    </div>
  );
}

/** Our own plain drawing of the map, for when Riot's picture is not available. */
function Drawn() {
  const blue = [
    [25.5, 53],
    [14, 56.7],
    [25.5, 43],
    [47, 36],
    [52, 27],
    [56, 18.5],
  ];
  const camps = [...blue, ...blue.map(([x, y]) => [100 - x, 100 - y])];
  return (
    <svg viewBox="0 0 100 100" role="img" aria-label="Summoner's Rift">
      <rect width="100" height="100" className="rift-jungle" />
      <path d="M0 14 L14 0 M86 100 L100 86" className="rift-edge" />
      <path d="M13 13 C 30 26, 34 40, 50 50 S 72 74, 87 87" className="rift-river" />
      <circle cx="33" cy="30" r="6" className="rift-pit" />
      <circle cx="67" cy="70" r="6" className="rift-pit" />
      <path d="M9 84 V18 Q9 9 18 9 H84 M16 91 H82 Q91 91 91 82 V16 M14 86 L86 14" className="rift-lane" />
      {camps.map(([x, y], i) => (
        <circle key={i} cx={x} cy={100 - y} r="2.200" className="rift-camp" />
      ))}
      <path d="M0 100 V82 Q18 82 18 100 Z" className="rift-blue" />
      <path d="M100 0 V18 Q82 18 82 0 Z" className="rift-red" />
    </svg>
  );
}
