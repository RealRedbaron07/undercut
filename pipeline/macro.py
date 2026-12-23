"""Early-game context per game and team, from the 10-player position samples GRID attaches to events.

Only what helps read a draft: where the jungler spends the first 14 minutes, who shows up to early kills,
and which first objectives a team takes. Everything stays per game so the app can re-aggregate for any date.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from state import KEY, OUT


def zone(u, v):
    """Coarse Summoner's Rift zones from normalised coordinates (0,0 = blue base, 1,1 = red base)."""
    d = v - u  # > 0 is the top side of the diagonal
    z = np.where(d > 0.12, "top", np.where(d < -0.12, "bot", "mid"))
    base = ((u < 0.2) & (v < 0.2)) | ((u > 0.8) & (v > 0.8))
    return np.where(base, "base", z)


def main():
    pl = pd.read_parquet(OUT / "players_roles.parquet")
    snaps = pd.read_parquet(OUT / "snaps.parquet")
    kills = pd.read_parquet(OUT / "kills.parquet")
    obj = pd.read_parquet(OUT / "objectives.parquet")
    role = pl[pl.role.notna()][KEY + ["player_id", "team_id", "role", "side"]]

    # jungler attention, 1:30 to 14:00
    j = snaps[(snaps.t >= 90) & (snaps.t <= 840)].merge(
        role[role.role == "jungle"][KEY + ["player_id", "side"]], on=KEY + ["player_id"]
    )
    u, v = (j.x - 300) / 15700, (j.y - 200) / 15800
    j = j.assign(zone=zone(u, v), enemy=np.where(j.side == "blue", u + v > 1.04, u + v < 0.96))
    att = (
        j[j.zone != "base"]
        .groupby(KEY + ["team_id"])
        .agg(
            n=("t", "size"),
            top=("zone", lambda z: (z == "top").mean()),
            mid=("zone", lambda z: (z == "mid").mean()),
            bot=("zone", lambda z: (z == "bot").mean()),
            invade=("enemy", "mean"),
        )
        .reset_index()
    )
    # first camp side: where the jungler is between 1:35 and 2:15
    f = j[(j.t >= 95) & (j.t <= 135) & (j.zone != "base")]
    fc = f.groupby(KEY + ["team_id"]).zone.agg(lambda z: z.value_counts().idxmax()).rename("start").reset_index()
    out = att.merge(fc, on=KEY + ["team_id"], how="left")

    # early kills the jungler took part in, by the lane of the victim (before 14:00)
    k = kills.merge(
        role[KEY + ["player_id", "role"]].rename(columns={"player_id": "victim", "role": "v_role"}), on=KEY + ["victim"]
    )
    k = k.merge(role[KEY + ["player_id", "team_id"]].rename(columns={"player_id": "killer"}), on=KEY + ["killer"])
    jg = role[role.role == "jungle"][KEY + ["team_id", "player_id"]].rename(columns={"player_id": "jg"})
    k = k.merge(jg, on=KEY + ["team_id"])
    helped = np.array([a in (b or "").split(",") for a, b in zip(k.jg, k.helpers)])
    k["with_jg"] = (k.killer == k.jg).to_numpy() | helped
    g1 = (
        k[k.with_jg].groupby(KEY + ["team_id", "v_role"]).size().unstack(fill_value=0).add_prefix("gank_").reset_index()
    )
    out = out.merge(g1, on=KEY + ["team_id"], how="left")

    # who takes each first objective
    obj = obj.sort_values("t")
    obj["kind"] = np.where(obj.what.str.startswith("tower"), "tower", obj.what)
    first = obj.drop_duplicates(KEY + ["kind"])
    for what in ("dragon", "grubs", "herald", "tower"):
        x = first[first.kind == what][KEY + ["team_id"]].assign(**{f"first_{what}": 1})
        has = first[first.kind == what][KEY].assign(**{f"any_{what}": 1})
        out = out.merge(x, on=KEY + ["team_id"], how="left").merge(has, on=KEY, how="left")
        out[f"first_{what}"] = np.where(out[f"any_{what}"].isna(), np.nan, out[f"first_{what}"].fillna(0))
        out = out.drop(columns=f"any_{what}")

    # lane gold lead at 15 minutes, per role
    g15 = snaps[(snaps.t >= 870) & (snaps.t <= 905)].sort_values("t").drop_duplicates(KEY + ["player_id"], keep="last")
    g15 = g15.merge(role[KEY + ["player_id", "role"]], on=KEY + ["player_id"])
    a = g15.merge(g15, on=KEY + ["role"], suffixes=("", "_o"))
    a = a[a.team_id != a.team_id_o]
    a["gd"] = a.gold - a.gold_o
    gd = a.pivot_table(index=KEY + ["team_id"], columns="role", values="gd").add_prefix("gd15_").reset_index()
    out = out.merge(gd, on=KEY + ["team_id"], how="left")
    out.to_parquet(OUT / "macro.parquet")
    print(out.shape, "median jungle samples per game:", out.n.median())
    return out


if __name__ == "__main__":
    main()
