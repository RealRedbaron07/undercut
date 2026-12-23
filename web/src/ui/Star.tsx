const PATH = "M12 1.8l3.1 6.6 7.1.9-5.2 5 1.3 7.1L12 18l-6.300 3.400 1.300-7.100-5.200-5 7.100-.9z";

export const Star = ({ size = 20, on = true }: { size?: number; on?: boolean }) => (
  <svg className="star" data-on={on || undefined} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
    <path d={PATH} />
  </svg>
);

/** A rating out of three, one star per good reason: he plays it, it fits this draft, it has been winning. */
export function Stars({ n, of = 3 }: { n: number; of?: number }) {
  return (
    <span
      className="stars"
      role="img"
      aria-label={`${n} of ${of} stars`}
      title="One star each: he plays it, it fits this draft, it has been winning"
    >
      {Array.from({ length: of }, (_, i) => (
        <Star key={i} on={i < n} />
      ))}
    </span>
  );
}
