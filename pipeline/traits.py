"""Which facts about a player are his, and which are luck?

A player rating is only fair if it measures something that lasts. So every player's series are dealt into two piles, odd
and even, and each measure is taken from both. If the two agree across players (within a role), the measure says something
about the player. If they do not, it would only rank people by luck, and the app does not show it.

Only the hackathon's own matches are used here. Nothing about a person is taken from anywhere else.

    python pipeline/traits.py     # writes data/derived/traits.json
"""

from __future__ import annotations

from collections import Counter, defaultdict
from math import exp, lgamma

import numpy as np
import pandas as pd
from beliefs import lane_table
from state import OUT, load, series_list, write_json

ENOUGH = 30  # games in each pile
SAMPLE = 20  # "how many champions does he bring in 20 games", so that playing more does not look like range


def different_in(champs: Counter, games: int) -> float:
    """Expected number of different champions in that many of his games, picked at random."""
    total = sum(champs.values())
    ways = lambda a, b: lgamma(a + 1) - lgamma(b + 1) - lgamma(a - b + 1)
    never = lambda k: exp(ways(total - k, games) - ways(total, games)) if total - k >= games else 0.0
    return sum(1 - never(k) for k in champs.values())


def main():
    games, drafts, players, champs = load()
    ss, n = series_list(games, drafts, players, champs), len(champs)
    piles = [defaultdict(lambda: defaultdict(list)) for _ in range(2)]
    role, seen, fill = {}, defaultdict(Counter), np.zeros((5, n))
    ever = defaultdict(Counter)
    for s in ss:
        for g in s["games"]:
            for line in g["lineup"].values():
                for r, (pid, _, c) in line.items():
                    ever[pid][c] += 1
                    fill[r, c] += 1
    for k, s in enumerate(ss):
        pile = piles[k % 2]
        for g in s["games"]:
            opening = [(t, c) for kind, t, c in g["actions"] if kind == "ban"][:6]
            for t, line in g["lineup"].items():
                aimed = np.zeros(5)
                for by, c in opening:
                    if by != t:  # a ban is aimed at whoever plays the champion, or else at the role that does
                        w = np.array([ever[line[r][0]][c] for r in range(5)], float)
                        w = w if w.sum() else fill[:, c]
                        aimed += w / max(w.sum(), 1e-9)
                for r, (pid, _, c) in line.items():
                    role[pid], mine = r, pile[pid]
                    mine["champs"].append(c)
                    mine["bans"].append(aimed[r])
                    if sum(seen[pid].values()) >= SAMPLE:
                        known, won = seen[pid][c] >= 3, t == g["winner"]
                        mine["new"].append(seen[pid][c] == 0)
                        mine["won_known" if known else "won_other"].append(won)
                        if g["no"] >= 3:
                            mine["late_known"].append(known)
        for g in s["games"]:
            for line in g["lineup"].values():
                for pid, _, c in line.values():
                    seen[pid][c] += 1
    _, lanes = lane_table(games, set())
    pile_of = {s["series_id"]: k % 2 for k, s in enumerate(ss)}
    for x in lanes[lanes.series_id.isin(pile_of)].itertuples():
        piles[pile_of[x.series_id]][x.player_id]["gold"].append(x.gd)
        piles[pile_of[x.series_id]][x.player_id_o]["gold"].append(-x.gd)

    mean = lambda v, least=8: float(np.mean(v)) if len(v) >= least else np.nan
    measures = dict(
        gold=lambda p: mean(p["gold"]),
        bans=lambda p: mean(p["bans"]),
        pool=lambda p: different_in(Counter(p["champs"]), SAMPLE),
        off_comfort=lambda p: mean(p["won_other"]) - mean(p["won_known"]),
        new_champions=lambda p: mean(p["new"]),
        familiar_late=lambda p: mean(p["late_known"]),
    )
    who = [pid for pid in role if min(len(p[pid]["champs"]) for p in piles) >= ENOUGH]
    out = dict(players=len(who), agree={})
    for name, measure in measures.items():
        t = pd.DataFrame(
            {
                "role": [role[p] for p in who],
                "a": [measure(piles[0][p]) for p in who],
                "b": [measure(piles[1][p]) for p in who],
            }
        ).dropna()
        within = t[["a", "b"]] - t.groupby("role")[["a", "b"]].transform("mean")
        out["agree"][name] = round(float(within.a.corr(within.b)), 2)
    write_json(OUT / "traits.json", out)
    print(out)


if __name__ == "__main__":
    main()
