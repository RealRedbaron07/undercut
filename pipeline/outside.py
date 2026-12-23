"""Pro matches from outside the hackathon data, reduced to champions.

The GRID feeds have no LPL, no international events, no LCK in 2026 and no LEC after June 2026, but the meta does not stop
there. Oracle's Elixir (oracleselixir.com, by Tim Sevenhuysen) publishes every pro league as yearly CSV files, free of
charge. Put them in data/outside/ and this step turns them into one small table: when a game was played, which champion
filled which role, and the order of picks and bans. Without files, everything works on the GRID matches alone.

No player or team is read from these files. The hackathon licence does not allow combining its data with other data to
profile people, and the forecasts do not need it: what other regions tell us is which champions are played, banned and
drafted together.

    python pipeline/outside.py
"""

from __future__ import annotations

import sys

import numpy as np
import pandas as pd
from state import KEY, OUT, ROOT, load

FILES = ROOT / "data" / "outside"
# Top leagues and international events, by the names Oracle's Elixir uses.
LEAGUES = [
    "LCK", "LPL", "LEC", "LCS", "LTA", "LTA N", "LTA S", "CBLOL", "LCP", "PCS", "VCS", "LJL",
    "MSI", "WLDs", "FST", "EWC", "ASI", "KeSPA", "DCup", "EM",
]  # fmt: skip
ROLES = {"top": 0, "jng": 1, "mid": 2, "bot": 3, "sup": 4}
ORDER_BANS, ORDER_PICKS = "FSFSFSSFSF", "FSSFFSSFFS"  # F: the team with first pick
SPELLED = {"Nunu": "Nunu & Willump", "Renata": "Renata Glasc", "Leblanc": "LeBlanc"}


def read(path, known):
    """One row per game: date, league, champions by role for both sides, and the draft in order."""
    want = ["gameid", "league", "date", "side", "position", "champion", "firstPick"]
    want += [f"{k}{i}" for k in ("ban", "pick") for i in range(1, 6)]
    raw = pd.read_csv(path, usecols=lambda c: c in want, dtype=str, low_memory=False)
    raw = raw[raw.league.isin(LEAGUES)]
    unknown, out = set(), []

    def champion(name):
        if not isinstance(name, str) or not name:
            return -1
        name = SPELLED.get(name, name)
        if name not in known:
            unknown.add(name)
            return -1
        return known[name]

    for gid, g in raw.groupby("gameid", sort=False):
        lines, teams = g[g.position != "team"], g[g.position == "team"]
        if len(lines) != 10 or len(teams) != 2:
            continue
        seats = {}
        for side, t in lines.groupby("side"):
            by_role = {ROLES.get(p, -1): champion(c) for p, c in zip(t.position, t.champion)}
            seats[side] = [by_role.get(r, -1) for r in range(5)]
        teams = teams.set_index("side")
        if set(seats) != {"Blue", "Red"} or set(teams.index) != {"Blue", "Red"}:
            continue
        first = next((s for s in ("Blue", "Red") if str(teams.firstPick.get(s)) in ("1", "1.0", "True")), "Blue")
        sides = {"F": first, "S": "Red" if first == "Blue" else "Blue"}
        orders = []
        for kind, order in (("ban", ORDER_BANS), ("pick", ORDER_PICKS)):
            seen, line = {"F": 0, "S": 0}, []
            for who in order:
                seen[who] += 1
                line.append(champion(teams.at[sides[who], f"{kind}{seen[who]}"]))
            orders.append(line)
        out.append(
            dict(
                game=gid,
                league=g.league.iloc[0],
                date=pd.Timestamp(g.date.iloc[0], tz="UTC"),
                blue=seats["Blue"],
                red=seats["Red"],
                bans=orders[0],
                picks=orders[1],
            )
        )
    return pd.DataFrame(out), unknown


def already_have(games, players, known):
    """Games the GRID feeds already cover, recognised by their ten champions within two days."""
    have = {}
    dates = {tuple(k): d for *k, d in games[[*KEY, "date"]].itertuples(index=False)}
    for key, g in players[players.champion.isin(known)].groupby(KEY):
        if key in dates and len(g) == 10:
            have.setdefault(frozenset(known[c] for c in g.champion), []).append(dates[key])
    return have


def main():
    files = sorted(FILES.glob("*.csv"))
    if not files:
        print(f"No files in {FILES}. The forecasts will use the GRID matches alone.")
        return 0
    games, _, players, champs = load()
    known = {c: i for i, c in enumerate(champs)}
    parts, unknown = [], set()
    for path in files:
        part, new = read(path, known)
        parts.append(part)
        unknown |= new
    table = pd.concat(parts, ignore_index=True).drop_duplicates("game").sort_values("date", ignore_index=True)
    have = already_have(games, players, known)
    twice = np.array(
        [
            any(abs((d - g.date).total_seconds()) < 2 * 86400 for d in have.get(frozenset(g.blue + g.red), []))
            for g in table.itertuples()
        ]
    )
    table = table[~twice].reset_index(drop=True)
    table.to_parquet(OUT / "outside.parquet")
    print(f"{len(table)} outside games kept, {twice.sum()} already in the GRID data")
    print(table.groupby([table.date.dt.year, "league"]).size().unstack(0, fill_value=0).to_string())
    if unknown:
        print("Never picked or banned in the GRID data, so left out:", ", ".join(sorted(unknown)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
