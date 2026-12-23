import type { Role } from "../engine/log";
import { roleName } from "../engine/series";

/** A tiny map for each role: the lane it owns is filled in. */
const SHAPE: Record<Role, React.ReactNode> = {
  0: <path d="M4 20V8a4 4 0 0 1 4-4h12" />,
  1: (
    <>
      <path d="M12 21v-9" />
      <path d="M12 12C6 11 4.500 7 5 3c4.500.5 7 4 7 9Z" className="fill" />
      <path d="M12 15c.5-4 3-6.500 7-6.500 0 4-3 6.500-7 6.500Z" className="fill" />
    </>
  ),
  2: <path d="M4 20 20 4" />,
  3: <path d="M4 20h12a4 4 0 0 0 4-4V4" />,
  4: (
    <path
      d="M12 21C7 18.500 4.500 15 4.500 10.500V5.500L12 3l7.500 2.500v5C19.500 15 17 18.500 12 21Z"
      className="fill"
    />
  ),
};

export function RoleIcon({ role, size = 26 }: { role: Role; size?: number }) {
  return (
    <svg className="role" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={roleName[role]}>
      {role !== 1 && role !== 4 && <rect x="2" y="2" width="20" height="20" rx="4" className="ground" />}
      {SHAPE[role]}
    </svg>
  );
}
