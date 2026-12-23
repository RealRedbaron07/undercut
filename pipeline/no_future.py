"""Proof that no forecast has seen the future: delete everything after a series and ask again.

For a handful of 2026 series, the evidence behind every pick is built twice: from the full history, and from a history
that ends with that series. If a single later game leaked in anywhere, the two would differ.

    python pipeline/no_future.py
"""

from __future__ import annotations

import sys

import backtest as B
import numpy as np
from state import damage_profile, load, series_list

SAMPLE = 4


def evidence(ss, n, profile, sid):
    """Everything the model knows at each pick of one series: clues, legal champions, and the pick itself."""
    D = B.collect(ss, n, profile)
    out = []
    for part in ("pre", "live"):
        at = [k for k, i in enumerate(D[part]["info"]) if i["sid"] == sid]
        out.append((np.stack([D[part]["X"][k] for k in at]), np.stack([D[part]["M"][k] for k in at])))
    return out


def main() -> int:
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n, profile = len(champs), damage_profile(players, champs)
    season = [i for i, s in enumerate(ss) if s["date"].year == 2026]
    for i in np.random.default_rng(26).choice(season[:-1], SAMPLE, replace=False):
        sid = ss[i]["series_id"]
        full = evidence(ss, n, profile, sid)
        past = evidence(ss[: i + 1], n, profile, sid)
        same = all(np.array_equal(a, b) for x, y in zip(full, past) for a, b in zip(x, y))
        print(
            f"series {sid}, {ss[i]['date']:%Y-%m-%d}: {len(ss) - i - 1} later series deleted, forecasts {'identical' if same else 'CHANGED'}"
        )
        if not same:
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
