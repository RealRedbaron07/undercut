"""Pro matches from outside the hackathon data, reduced to champions.

The GRID feeds have no LPL, no international events, no LCK in 2026 and no LEC after June 2026, but the meta does not stop
there. Oracle's Elixir (oracleselixir.com, by Tim Sevenhuysen) publishes every pro league as yearly CSV files, free of
charge. Put them in data/outside/ and this step turns them into one table of drafts: which champion filled which role, the
order of picks and bans, and how the result compared with what the teams' strength promised. Without files, everything
works on the GRID matches alone.

No player or team leaves this step. The hackathon licence does not allow combining its data with other data to profile
people, so names are used only while reading, to count fairly: a team's strength, so that a champion gets no credit for
being played by the better team, and how often one player has just repeated a champion, so that a favourite of one star
does not look like the meta. What is kept are those two numbers, never whose they were.

    python pipeline/outside.py
"""

from __future__ import annotations

import sys
from collections import defaultdict

import numpy as np
import pandas as pd
from state import OUT, ROOT, Repeats, day_of, expected_score, load, patch_number, series_list, write_json

FILES = ROOT / "data" / "outside"
ROLE = {"top": 0, "jng": 1, "mid": 2, "bot": 3, "sup": 4, "team": 5}
BANS, PICKS = [f"ban{i}" for i in range(1, 6)], [f"pick{i}" for i in range(1, 6)]
WANT = [
    "gameid",
    "league",
    "date",
    "patch",
    "side",
    "position",
    "playerid",
    "teamid",
    "firstPick",
    "champion",
    "result",
]
SPELLED = {"Nunu": "Nunu & Willump", "Renata": "Renata Glasc", "Leblanc": "LeBlanc"}

# Leagues by the names Oracle's Elixir uses. Anything not listed is a regional or academy league.
KIND = dict.fromkeys(["LCK", "LPL", "MSI", "WLDs", "FST", "EWC", "ASI"], "top")
KIND |= dict.fromkeys(["LEC", "LCS", "LTA N", "LTA"], "west")
KIND |= dict.fromkeys(
    ["LTA S", "CBLOL", "LCP", "PCS", "VCS", "LJL", "AC", "KeSPA Cup", "DCup", "DCGI", "EM", "CT"], "major"
)
HOME = {"LCS": "NA", "LTA N": "NA", "LTA": "NA", "LTA S": "BR", "CBLOL": "BR"}


def read(path, known):
    """One row per game, blue side first, with the names still in it."""
    raw = pd.read_csv(path, usecols=[*WANT, *BANS, *PICKS], dtype=str)
    raw = raw.assign(seat=raw.position.map(ROLE), red=raw.side.eq("Red")).dropna(subset=["seat"])
    raw = raw[raw.groupby("gameid").gameid.transform("size") == 12].sort_values(["gameid", "red", "seat"])
    for c in ["champion", *BANS, *PICKS]:
        raw[c] = raw[c].replace(SPELLED).map(known).fillna(-1).astype(int)
    grid = lambda columns: raw[columns].to_numpy().reshape(-1, 2, 6, len(columns))
    who, champion = grid(["playerid"])[:, :, :5, 0], grid(["champion"])[:, :, :5, 0]
    team = raw[raw.seat == 5]
    pairs = lambda columns: team[columns].to_numpy().reshape(-1, 2, len(columns))
    head = team.iloc[::2]
    return pd.DataFrame(
        dict(
            game=head.gameid.to_numpy(),
            league=head.league.to_numpy(),
            date=pd.to_datetime(head.date, utc=True).to_numpy(),
            patch=head.patch.map(patch_number).to_numpy(),
            seats=list(champion),
            players=list(who),
            teams=list(pairs(["teamid"])[:, :, 0]),
            bans=list(pairs(BANS)),
            order=list(pairs(PICKS)),
            red_first=pairs(["firstPick"])[:, 1, 0] == "1",
            won=pairs(["result"])[:, 0, 0] == "1",
        )
    )


def draft_order(order, seats, red_first):
    """Picks in the order they were made, or nothing if the file only lists them by seat."""
    first, second = order[int(red_first)], order[1 - int(red_first)]
    if min(*first, *second) < 0 or np.array_equal(order, seats) or not np.array_equal(np.sort(order), np.sort(seats)):
        return []
    turns = {"F": iter(first), "S": iter(second)}
    return [int(next(turns[t])) for t in "FSSFFSSFFS"]


# The browser gets these numbers in 35 bytes per match (see export.py). They are rounded here, so that both engines
# work with exactly the same values.
STEP = dict(day=50, over=127, fresh=15)


def rounded(value, kind):
    return round(value * STEP[kind]) / STEP[kind]


def count_fairly(table):
    """Adds what a champion may be credited with: results beyond the team's strength, and picks one player did not just repeat."""
    rating, repeats, over, fresh = defaultdict(lambda: 1500.0), Repeats(), [], []
    for g in table.itertuples():
        day = day_of(g.date)
        blue, red = g.teams
        surprise = float(g.won) - expected_score(rating[blue] - rating[red])
        rating[blue] += 28 * surprise
        rating[red] -= 28 * surprise
        over.append(rounded(surprise, "over"))
        fresh.append(
            [rounded(repeats.weight(day, p, c), "fresh") for ps, cs in zip(g.players, g.seats) for p, c in zip(ps, cs)]
        )
    return table.assign(over=over, fresh=fresh)


def second_opinion(ss, table):
    """Which matches are ours as well, and do the two sources agree on them? Returns (rows of `table`, what we compared).

    A match is the same if its ten champions were played within two days of the series.
    """
    by_ten = defaultdict(list)
    for i, g in enumerate(table.itertuples()):
        by_ten[frozenset(g.seats.ravel().tolist())].append(i)
    ours, same = set(), dict(games=0, found=0, seats=0, seats_same=0, winner_same=0, order=0, order_same=0)
    for s in ss:
        for g in s["games"]:
            seats = [[g["lineup"][t][r][2] for r in range(5)] for t in (g["blue"], g["red"])]
            near = [
                (abs((table.date.iloc[i] - s["date"]).total_seconds()), i)
                for i in by_ten.get(frozenset(seats[0] + seats[1]), [])
            ]
            ours |= {i for gap, i in near if gap < 2 * 86400}
            same["games"] += 1
            if not near or min(near)[0] > 2 * 86400:
                continue
            other = table.iloc[min(near)[1]]
            same["found"] += 1
            same["seats"] += 10
            same["seats_same"] += int((other.seats == np.array(seats)).sum())
            same["winner_same"] += int(other.won == (g["winner"] == g["blue"]))
            order = draft_order(other.order, other.seats, other.red_first)
            if g["drafted"] and order:
                same["order"] += 1
                same["order_same"] += order == [c for kind, _, c in g["actions"] if kind == "pick"]
    return ours, same


def main():
    files = sorted(FILES.glob("*.csv"))
    if not files:
        print(f"No files in {FILES}. The forecasts will use the GRID matches alone.")
        return 0
    games, drafts, players, champs = load()
    known = {c: i for i, c in enumerate(champs)}
    table = pd.concat([read(path, known) for path in files], ignore_index=True)
    table["date"] = pd.to_datetime(table.date, utc=True)
    table = count_fairly(table.drop_duplicates("game").sort_values(["date", "game"], ignore_index=True))
    ours, same = second_opinion(series_list(games, drafts, players, champs), table)
    write_json(OUT / "second_opinion.json", same)
    print("The same games in two sources:", same)
    twice = np.isin(np.arange(len(table)), list(ours))
    table = table[~twice]
    out = pd.DataFrame(
        dict(
            day=[rounded(day_of(d), "day") for d in table.date],
            league=table.league,
            home=table.league.replace(HOME),
            kind=table.league.map(KIND).fillna("low"),
            seats=[s.ravel().tolist() for s in table.seats],
            fresh=table.fresh,
            early_bans=[b[:, :3].ravel().tolist() for b in table.bans],
            late_bans=[b[:, 3:].ravel().tolist() for b in table.bans],
            picks=[draft_order(*x) for x in zip(table.order, table.seats, table.red_first)],
            over=table.over,
            patch=table.patch,
        )
    )
    out.to_parquet(OUT / "outside.parquet", index=False)
    print(f"{len(out)} games from elsewhere, {twice.sum()} more were already in the GRID data")
    year = table.date.dt.year.to_numpy()
    print(out.groupby([year, "kind"]).size().unstack(0, fill_value=0).to_string())
    return 0


if __name__ == "__main__":
    sys.exit(main())
