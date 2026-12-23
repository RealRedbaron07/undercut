import { useState } from "react";
import type { Champ as Champion } from "../engine/log";
import { portraits } from "./art";
import { Star } from "./Star";

export interface Look {
  /** Burned or banned. */
  gone?: boolean;
  /** 0 to 1: how likely it is to still be there. Fades the portrait. */
  there?: number;
  size?: number;
  tone?: "us" | "them" | "both";
  /** One of our best picks right now. */
  best?: boolean;
}

/** A champion square. Gone means greyed and crossed; a chance of being gone means faded. */
export function Champ({ champ, gone, there = 1, size = 60, tone, best }: Look & { champ: Champion }) {
  const [source, setSource] = useState(0);
  const url = portraits(champ.key)[source];
  return (
    <span
      className="champ"
      data-gone={gone ? (size < 34 ? "small" : "") : undefined}
      data-tone={tone}
      style={{ ["--s" as string]: `${size}px`, ["--there" as string]: there }}
      title={champ.name}
    >
      {url ? (
        <img src={url} alt={champ.name} loading="lazy" draggable={false} onError={() => setSource((n) => n + 1)} />
      ) : (
        <span className="champ-name">{champ.name}</span>
      )}
      {best && <Star size={Math.max(16, size * 0.36)} />}
    </span>
  );
}
