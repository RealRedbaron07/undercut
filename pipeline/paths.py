"""Where junglers and supports are in the first 14 minutes, small enough to load in a browser.

Every ten seconds or so the feed says where all ten players stand. Junglers and supports are the two roles that move
between lanes, so their positions are what a macro scouting report is about. Kept per game, so the app can add up any
team, side and stretch of time, and never shows a coach something from after the date being looked at.

    web/public/data/paths.json   (git-ignored) {game id: [times, blue jungle, red jungle, blue support, red support]}

Times are one character per sample, positions two (column, row) on a 64 x 64 grid of the map.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from state import KEY, OUT, WEB, write_json

DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"
START, END, STEP = 90, 840, 12  # seconds: camps spawn at 1:30, plates fall at 14:00
SIZE = 14_900  # game units from one corner of the Rift to the other
SEATS = [("blue", "jungle"), ("red", "jungle"), ("blue", "support"), ("red", "support")]


def letters(values: np.ndarray) -> str:
    return "".join(DIGITS[int(v)] for v in np.clip(values, 0, 63))


def main():
    snaps = pd.read_parquet(OUT / "snaps.parquet").drop(columns=["team_id"])
    players = pd.read_parquet(OUT / "players_roles.parquet")
    seats = players[players.role.isin(["jungle", "support"])][[*KEY, "player_id", "side", "role"]]
    s = snaps[(snaps.t >= START) & (snaps.t < END)].merge(seats, on=[*KEY, "player_id"])
    s["col"], s["row"] = s.x / SIZE * 64, s.y / SIZE * 64
    out = {}
    for (_, _, game), g in s.groupby(KEY, sort=False):
        times = np.sort(g.t.unique())
        rows = [letters((times - START) // STEP)]
        for side, role in SEATS:
            p = g[(g.side == side) & (g.role == role)].drop_duplicates("t").set_index("t").reindex(times)
            if p.col.isna().any():  # a seat we could not place, or a gap in the feed
                rows.append("")
                continue
            rows.append("".join(a + b for a, b in zip(letters(p.col.to_numpy()), letters(p.row.to_numpy()))))
        out[game] = rows
    write_json(WEB / "public" / "data" / "paths.json", out, separators=(",", ":"))
    size = (WEB / "public" / "data" / "paths.json").stat().st_size
    print(
        len(out),
        "games,",
        round(size / 1e3),
        "KB,",
        sum(not v[1] or not v[2] for v in out.values()),
        "without a jungler",
    )


if __name__ == "__main__":
    main()
