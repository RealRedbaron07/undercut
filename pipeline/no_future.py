"""Proof that no forecast has seen the future: delete everything after a series and ask again.

For a handful of 2026 series, the evidence behind every pick is built twice: from the full history, and from a history
that ends with that series, in the GRID data and in the matches from other leagues alike. If a single later game leaked in
anywhere, the two would differ. It also looks for the series itself hiding among the matches from elsewhere.

    python pipeline/no_future.py
"""

from __future__ import annotations

import sys

import backtest as B
import numpy as np
from state import SPACING, background, load, series_list

SAMPLE = 4


def evidence(ss, n, profile, sid):
    """Everything the model knows at each pick of one series: clues, legal champions, and the pick itself."""
    pre, live, _ = B.collect(ss, n, profile)
    out = []
    for part in (pre, live):
        at = part.column("sid") == sid
        X, M, _ = part.arrays()
        out.append((X[at], M[at]))
    return out


def hidden_twins(ss, outside):
    """Matches from elsewhere that look like a game of the series they would inform: same league, day and most champions."""
    twins = 0
    for s in ss:
        near = [g for g in outside if g.home == s["league"] and s["day"] - 2 < g.day < s["day"] - SPACING]
        for g in s["games"]:
            ten = {c for line in g["lineup"].values() for _, _, c in line.values()}
            twins += sum(len(ten & set(o.seats)) >= 8 for o in near)
    return twins


def main() -> int:
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n, profile = len(champs), background(players, champs)
    twins = hidden_twins(ss, profile.outside)
    print(f"{len(profile.outside)} matches from elsewhere, {twins} of them a copy of a game they would inform")
    season = [i for i, s in enumerate(ss) if s["date"].year == 2026]
    for i in np.random.default_rng(26).choice(season[:-1], SAMPLE, replace=False):
        sid = ss[i]["series_id"]
        full = evidence(ss, n, profile, sid)
        until = profile._replace(outside=[g for g in profile.outside if g.day < ss[i]["day"]])
        past = evidence(ss[: i + 1], n, until, sid)
        same = all(np.array_equal(a, b) for x, y in zip(full, past) for a, b in zip(x, y))
        later = len(profile.outside) - len(until.outside)
        print(
            f"series {sid}, {ss[i]['date']:%Y-%m-%d}: {len(ss) - i - 1} later series and {later} later matches deleted, "
            f"forecasts {'identical' if same else 'CHANGED'}"
        )
        if not same:
            return 1
    return int(twins > 0)


if __name__ == "__main__":
    sys.exit(main())
