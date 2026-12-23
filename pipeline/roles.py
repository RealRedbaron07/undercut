"""Infer each player's role, because GRID does not provide one and list order is not reliable.

Per game:  jungle  = most jungle camps,
           support = fewest lane minions (tie-broken by vision),
           bot     = the laner who spends the lane phase next to the support,
           mid     = the laner closest to the diagonal,
           top     = whoever is left.
"Next to the support" is what makes this survive the 2025 lane-swap meta, where bot laners start top.
Then each player's own majority role (same team, same year) overrules the odd misread game.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

OUT = Path(__file__).resolve().parents[1] / "data" / "derived"
KEY = ["series_id", "session", "game_id"]
ROLES = ["top", "jungle", "mid", "bot", "support"]


def per_game_roles(players: pd.DataFrame, snaps: pd.DataFrame) -> pd.DataFrame:
    active = players[(players.status == "active") & players.champion.notna()].copy()
    sizes = active.groupby(KEY + ["team_id"]).player_id.transform("size")
    active = active[sizes == 5]

    lane = snaps[(snaps.t >= 150) & (snaps.t <= 480)]
    lane = lane.assign(u=(lane.x - 300) / 15700, v=(lane.y - 200) / 15800)
    pos = {
        k: grp.pivot_table(index="t", columns="player_id", values=["u", "v"])
        for k, grp in lane.groupby(KEY + ["team_id"])
    }

    rows = []
    for key, team in active.groupby(KEY + ["team_id"]):
        team = team.set_index("player_id")
        jungle = team.jungle_cs.idxmax()
        rest = team.drop(index=jungle)
        support = (rest.minions - rest.vision.fillna(0) * 0.5).idxmin()
        lanes = rest.drop(index=support).index.tolist()
        role = {jungle: "jungle", support: "support"}
        grid = pos.get(key)
        margin = np.nan
        if grid is not None and all(p in grid["u"].columns for p in lanes + [support]):
            u, v = grid["u"], grid["v"]
            near_support = {p: float(np.nanmean(np.hypot(u[p] - u[support], v[p] - v[support]) < 0.12)) for p in lanes}
            diagonal = {p: float(np.nanmean(np.abs(u[p] - v[p]) < 0.18)) for p in lanes}
            # try all 6 assignments of the three laners, keep the best
            best, second = None, None
            for t in lanes:
                for m in lanes:
                    for b in lanes:
                        if len({t, m, b}) < 3:
                            continue
                        score = 2.0 * near_support[b] - near_support[t] + 1.5 * diagonal[m]
                        if best is None or score > best[0]:
                            second, best = best, (score, t, m, b)
                        elif second is None or score > second[0]:
                            second = (score, t, m, b)
            margin = best[0] - second[0]
            role |= {best[1]: "top", best[2]: "mid", best[3]: "bot"}
        for pid, r in role.items():
            rows.append((*key, pid, r, margin))
    return pd.DataFrame(rows, columns=KEY + ["team_id", "player_id", "role_game", "margin"])


def main():
    players = pd.read_parquet(OUT / "players.parquet")
    games = pd.read_parquet(OUT / "games.parquet")
    snaps = pd.read_parquet(OUT / "snaps.parquet")
    roles = per_game_roles(players, snaps)
    df = players.merge(roles, on=KEY + ["team_id", "player_id"], how="left")
    df = df.merge(games[KEY + ["scheduled"]], on=KEY)
    df["year"] = df.scheduled.str[:4]

    votes = (
        df[df.role_game.notna()]
        .groupby(["player_id", "team_id", "year", "role_game"])
        .size()
        .rename("n")
        .reset_index()
        .sort_values("n", ascending=False)
    )
    total = votes.groupby(["player_id", "team_id", "year"]).n.transform("sum")
    votes["share"] = votes.n / total
    major = votes.drop_duplicates(["player_id", "team_id", "year"])
    df = df.merge(
        major[["player_id", "team_id", "year", "role_game", "share"]].rename(columns={"role_game": "role_major"}),
        on=["player_id", "team_id", "year"],
        how="left",
    )

    # Use the player's usual role whenever that yields a full, non-overlapping line-up; otherwise trust the game read.
    df["role"] = df.role_major
    clean = df[df.role_game.notna()].groupby(KEY + ["team_id"]).role_major.transform("nunique") == 5
    df.loc[df.role_game.notna(), "role"] = np.where(
        clean, df.loc[df.role_game.notna(), "role_major"], df.loc[df.role_game.notna(), "role_game"]
    )
    df.loc[df.role_game.isna(), "role"] = None

    ok = df[df.role.notna()]
    print(
        "team-games with 5 distinct roles:",
        (ok.groupby(KEY + ["team_id"]).role.nunique() == 5).mean().round(4),
        "of",
        ok.groupby(KEY + ["team_id"]).ngroups,
    )
    print("game read agrees with the player's usual role:", (ok.role_game == ok.role_major).mean().round(4))
    print("line-ups that needed the per-game read:", int((~clean).sum() / 5))
    df.drop(columns=["scheduled", "year"]).to_parquet(OUT / "players_roles.parquet")


if __name__ == "__main__":
    main()
