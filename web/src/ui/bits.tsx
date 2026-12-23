import type { ReactNode } from "react";

export const pct = (v: number) => (v > 0 && v < 0.01 ? "<1%" : `${Math.round(100 * v)}%`);
export const signed = (v: number, digits = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}`;
/** Match day in the league's own time zone, so an evening LCS series is not dated tomorrow. */
export const day = (s: { date: number; league: number }) =>
  new Date(s.date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: ["America/Los_Angeles", "Europe/Berlin", "Asia/Seoul", "America/Sao_Paulo"][s.league],
  });

export function Switch<T extends string | number>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: { value: T; text: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="switch" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={o.value === value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}
