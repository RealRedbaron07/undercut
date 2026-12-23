"""Everything a coach could have known *before* a given series, rebuilt in time order.

`Book` is fed one finished series at a time. Asking it for a snapshot can therefore never leak the future:
the snapshot for a series is taken first, and only afterwards are that series' games written into the book.
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import NamedTuple

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "derived"  # git-ignored: everything here still contains GRID data
WEB = ROOT / "web"
KEY = ["series_id", "session", "game_id"]
ROLES = ["top", "jungle", "mid", "bot", "support"]
RI = {r: i for i, r in enumerate(ROLES)}
START = pd.Timestamp("2025-01-01", tz="UTC")

# Half-lives in days: how quickly each kind of fact goes stale. All chosen on 2025.
HALF_LIFE = dict(
    own=45.0,  # what a player has been picking
    meta=14.0,  # what everybody has been picking; pro meta moves with the two-week patch cycle
    meta_fast=6.0,  # what changed this week
    home=28.0,  # the same, inside one league
    pairs=75.0,  # who is drafted together, and into whom
    results=45.0,  # how it went lately
    order=60.0,  # which role is picked when
    timing=90.0,  # early pick or something held back
    slow=150.0,  # how strong a champion is, which roles it can fill, which players are alike
)
POPULAR = dict(west=3.0, low=0.3)  # how much one pick counts towards the meta of North America and Europe; others 1
SMALL = dict(low=0.3)  # regional leagues, where the question is what pros do
SPACING = 0.25  # days between a match elsewhere and the series it may inform, so nothing from the same evening slips in


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, value, **options) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Browsers cannot read NaN, so it is better to stop here than to publish a broken file.
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, **options), encoding="utf-8")


def league_of(event: str) -> str:
    """LTA North and LCS are the same North American league under two names."""
    head = event.split(" - ")[0]
    return {
        "LTA North": "NA",
        "LCS": "NA",
        "LTA Cross-Conference": "NA",
        "LTA South": "BR",
        "LCK": "LCK",
        "LEC": "LEC",
    }.get(head, head)


KIND = dict(LCK="top", NA="west", LEC="west", BR="major")  # the GRID leagues; pipeline/outside.py sorts the others


def day_of(date) -> float:
    return (date - START).total_seconds() / 86400


def patch_number(patch) -> int:
    """15.8 and 15.08 are both patch 1508, so that they sort; 0 if unknown."""
    year, _, number = str(patch).partition(".")
    return int(year) * 100 + int(number) if year.isdigit() and number.isdigit() else 0


def expected_score(gap):
    """Chance that blue wins, from the difference in rating. Blue side is worth 25 points."""
    return 1 / (1 + 10 ** (-(gap + 25) / 400))


def load():
    games = pd.read_parquet(OUT / "games.parquet")
    drafts = pd.read_parquet(OUT / "drafts.parquet")
    players = pd.read_parquet(OUT / "players_roles.parquet")
    games["date"] = pd.to_datetime(games.scheduled)
    games = games[games.winner.notna()].sort_values(["date", "series_id", "game_no"]).reset_index(drop=True)
    players = players.merge(games[KEY].assign(year=games.date.dt.year), on=KEY, how="left")
    from champions import everyone

    # Every champion in the game, so that a surprise pick can be entered; one abandoned LCK series has a nameless pick.
    champs = sorted((set(everyone()) | set(drafts.champion) | set(players.champion.dropna())) - {""})
    return games, drafts, players, champs


class Drafted(NamedTuple):
    """One game, reduced to what it says about champions. GRID games and games from elsewhere come in the same shape."""

    day: float  # since 2025 began
    home: str  # its league, so that a team can be compared with its own
    kind: str  # "top": LCK, LPL and international events. "west": North America and Europe. "major", "low": the rest
    seats: list  # champion per role, blue then red; -1 where unknown
    fresh: list  # same order: 1, or less when the same player keeps repeating the champion
    early_bans: list  # the first three of each team, before a single champion is on the board
    late_bans: (
        list  # the last two, with six picks on the board: often there to close a counterpick, not a sign of the meta
    )
    picks: list  # in draft order; empty where only the seats were recorded
    over: float  # blue's result minus what the team ratings promised
    patch: int = 0  # not used by the forecasts; tried.py asks whether it should be


def load_outside():
    """Matches from other leagues (pipeline/outside.py). Optional: without them this is empty."""
    path = OUT / "outside.parquet"
    if not path.exists():
        return []
    t = pd.read_parquet(path)
    as_list = lambda v: [x.item() for x in v]
    return [
        Drafted(
            g.day,
            g.home,
            g.kind,
            *(as_list(v) for v in (g.seats, g.fresh, g.early_bans, g.late_bans, g.picks)),
            g.over,
            g.patch,
        )
        for g in t.itertuples(index=False)
    ]


class Background(NamedTuple):
    """What a Book is told up front, before it reads its first series."""

    phys: np.ndarray  # share of each champion's damage that is physical
    weight: np.ndarray  # typical share of its team's damage
    outside: list  # matches from other leagues, read as time passes


def background(players, champs):
    return Background(*damage_profile(players, champs), load_outside())


def damage_profile(players, champs):
    """(physical share, typical share of team damage) per champion, both measured in the pro games of 2025.

    2025 alone, like everything else that is learned, so the 2026 test stays a test. The share comes from champions.csv.
    """
    from champions import physical_share

    p = players[players.role.notna() & (players.year == 2025)].copy()
    p["ds"] = p.damage / p.groupby(KEY + ["team_id"]).damage.transform("sum")
    typical = p.groupby("champion").ds.mean()
    return np.array([physical_share(c) for c in champs]), np.array([float(typical.get(c, 0.15)) for c in champs])


def series_list(games, drafts, players, champs):
    """Turn the flat tables into a list of series, each a list of games with ordered draft actions."""
    ci = {c: i for i, c in enumerate(champs)}
    act = {k: v for k, v in drafts.sort_values("seq").groupby(KEY)}
    line = {k: v for k, v in players[players.role.notna()].groupby(KEY)}
    out = []
    for (sid, sess), grp in games.groupby(["series_id", "session"], sort=False):
        first = grp.iloc[0]
        entry = dict(
            series_id=sid,
            session=int(sess),
            date=first.date,
            day=day_of(first.date),
            event=first.event,
            stage=first.stage,
            format=first.format,
            best_of=int(first.format.split("-")[-1]),
            league=league_of(first.event),
            games=[],
        )
        for g in grp.itertuples():
            key = (g.series_id, g.session, g.game_id)
            if key not in act or key not in line:
                continue
            lp = line[key]
            lineup = {}
            for team, t in lp.groupby("team_id"):
                lineup[team] = {
                    RI[r.role]: (r.player_id, r.player, ci[r.champion]) for r in t.itertuples() if r.champion in ci
                }
            if len(lineup) != 2 or any(len(v) != 5 for v in lineup.values()):
                continue
            role_of = {(team, c): r for team, v in lineup.items() for r, (_, _, c) in v.items()}
            actions = [(a.action, a.team_id, ci[a.champion]) for a in act[key].itertuples()]
            by_role = [role_of.get((t, c), 9) for kind, t, c in actions if kind == "pick"]
            entry["games"].append(
                dict(
                    game_id=g.game_id,
                    no=int(g.game_no),
                    patch=g.patch,
                    blue=g.blue_id,
                    red=g.red_id,
                    blue_name=g.blue_name,
                    red_name=g.red_name,
                    first_pick=g.first_pick,
                    winner=g.winner,
                    lineup=lineup,
                    role_of=role_of,
                    actions=actions,
                    # A few games list their picks top, top, jungle, jungle and so on: the seating, not a draft.
                    drafted=by_role != sorted(by_role),
                    seconds=g.seconds,
                )
            )
        if entry["games"]:
            out.append(entry)
    out.sort(key=lambda s: (s["date"], s["series_id"]))
    return out


def phase_of(slot):
    """Picks 1-3 open the draft, 4-6 close the first rotation, 7-10 come after the second bans."""
    return 0 if slot < 3 else 1 if slot < 6 else 2


class Decay:
    """Counts that fade with a half-life.

    Adding a game does not touch the old counts. New ones go in with a weight that grows over time instead, and reading
    scales everything back. The numbers are the same, and a season of games costs a fraction of the work.
    """

    def __init__(self, shape, half_life):
        self.v, self.hl = np.zeros(shape), half_life

    def at(self, day):
        return self.v * 2.0 ** (-day / self.hl)

    def add(self, day, idx, amount=1.0):
        np.add.at(self.v, idx, amount * 2.0 ** (day / self.hl))


class Repeats:
    """How much the next pick of a champion by the same player still says about the champion.

    The first one counts in full, the second half, and so on; after a two-week break it is news again. Without this, one
    star's favourite looks like the meta.
    """

    def __init__(self, half_life=HALF_LIFE["meta"]):
        self.seen, self.hl = {}, half_life

    def weight(self, day, player, champ):
        count, last = self.seen.get((player, champ), (0.0, day))
        count *= 0.5 ** ((day - last) / self.hl)
        if isinstance(player, str) and champ >= 0:
            self.seen[player, champ] = (count + 1, day)
        return 1 / (1 + count)


class Book:
    def __init__(self, n, phys=None, weight=None, outside=()):
        self.n = n
        self.outside, self.outside_read = outside, 0  # in time order; read up to the moment we are looking at
        self.phys = np.full(n, 0.55) if phys is None else phys  # physical share of each champion's damage
        self.weight = np.full(n, 0.2) if weight is None else weight  # typical share of team damage
        hl = HALF_LIFE
        # Champions, from every league.
        self.meta, self.meta_fast = Decay((5, n), hl["meta"]), Decay((5, n), hl["meta_fast"])
        self.home = defaultdict(lambda: Decay((5, n), hl["home"]))
        self.wanted = defaultdict(lambda: Decay(n, hl["meta"]))  # picked, or banned before the first pick
        self.early_ban, self.late_ban = (defaultdict(lambda: Decay(n, hl["meta"])) for _ in range(2))
        self.recent = defaultdict(lambda: Decay(1, hl["meta"]))  # games behind the three above
        self.fill = Decay((5, n), hl["slow"])
        self.together, self.against = Decay((5, 5, n, n), hl["pairs"]), Decay((5, 5, n, n), hl["pairs"])
        self.seated, self.paired = Decay((5, n), hl["pairs"]), Decay(1, hl["pairs"])
        self.slot_role = Decay((10, 5), hl["order"])
        self.timing, self.timing_all = Decay((n, 3), hl["timing"]), Decay(3, hl["timing"])
        # [results beyond what the teams' strength promised, games], everywhere and among the best.
        self.strength, self.abroad = Decay((n, 2), hl["slow"]), Decay((n, 2), hl["results"])
        # Players and teams, from the GRID data alone.
        self.own, self.own_long = (defaultdict(lambda h=h: Decay(n, hl[h])) for h in ("own", "slow"))
        self.raw, self.wins = (defaultdict(lambda: np.zeros(n)) for _ in range(2))
        self.lately = defaultdict(lambda: Decay((n, 2), hl["results"]))  # [wins, games] on each champion
        self.role_players = [set() for _ in range(5)]
        self.repeats = Repeats()
        # Bans a team makes, and bans aimed at it: [the first three of a draft, the last two].
        self.team_ban, self.team_banned = (
            [defaultdict(lambda: Decay(n, hl["own"])) for _ in range(2)] for _ in range(2)
        )
        self.team_games = defaultdict(lambda: Decay(1, hl["own"]))
        self.team_slot_role = defaultdict(lambda: Decay((10, 5), hl["order"]))
        self.elo = defaultdict(lambda: 1500.0)

    def catch_up(self, day):
        """Read every match from elsewhere that was over well before this moment."""
        while self.outside_read < len(self.outside) and self.outside[self.outside_read].day < day - SPACING:
            self.learn(self.outside[self.outside_read])
            self.outside_read += 1

    def learn(self, g: Drafted):
        """What one game says about champions, whoever played it."""
        day, small = g.day, SMALL.get(g.kind, 1.0)
        seats = [
            (side, r, c, f) for i, (c, f) in enumerate(zip(g.seats, g.fresh)) for side, r in [divmod(i, 5)] if c >= 0
        ]
        role = {c: r for _, r, c, _ in seats}
        side, r, c, fresh = (np.array(v) for v in zip(*seats)) if seats else [np.zeros(0, int)] * 4
        popular = fresh * POPULAR.get(g.kind, 1.0)
        self.meta.add(day, (r, c), popular)
        self.meta_fast.add(day, (r, c), popular)
        self.home[g.home].add(day, (r, c))
        self.fill.add(day, (r, c), small)
        self.seated.add(day, (r, c))
        self.paired.add(day, 0)
        i, j = np.nonzero((side[:, None] == side) & (r[:, None] != r))
        self.together.add(day, (r[i], r[j], c[i], c[j]))
        i, j = np.nonzero(side[:, None] != side)
        self.against.add(day, (r[i], r[j], c[i], c[j]))
        early, late = (np.array([b for b in bans if b >= 0], int) for bans in (g.early_bans, g.late_bans))
        for scope in (g.home, "all"):
            w = small if scope == "all" else 1.0
            self.wanted[scope].add(day, c, w)
            self.wanted[scope].add(day, early, w)
            self.early_ban[scope].add(day, early, w)
            self.late_ban[scope].add(day, late, w)
            self.recent[scope].add(day, 0, w)
        for slot, x in enumerate(g.picks):
            if x >= 0:
                self.timing.add(day, (x, phase_of(slot)), small)
                self.timing_all.add(day, phase_of(slot), small)
                if x in role and slot < 10:
                    self.slot_role.add(day, (slot, role[x]), small)
        for counter in (self.strength, self.abroad) if g.kind == "top" else (self.strength,):
            counter.add(day, (c, 0), np.where(side == 0, g.over, -g.over))
            counter.add(day, (c, 1))

    def write(self, s):
        """Add a finished series: its champions, and what it says about the players and teams in it."""
        day = s["day"]
        self.catch_up(day)
        for g in s["games"]:
            blue, red = g["blue"], g["red"]
            over = float(g["winner"] == blue) - expected_score(self.elo[blue] - self.elo[red])
            line = [(t, r, *g["lineup"][t][r]) for t in (blue, red) for r in range(5)]
            bans = [c for kind, _, c in g["actions"] if kind == "ban"]
            picks = [(t, c) for kind, t, c in g["actions"] if kind == "pick"] if g["drafted"] else []
            self.learn(
                Drafted(
                    day,
                    s["league"],
                    KIND.get(s["league"], "major"),
                    [c for *_, c in line],
                    [self.repeats.weight(day, pid, c) for _, _, pid, _, c in line],
                    bans[:6],
                    bans[6:],
                    [c for _, c in picks],
                    over,
                    patch_number(g["patch"]),
                )
            )
            for t, r, pid, _, c in line:
                won = t == g["winner"]
                self.own[pid].add(day, c)
                self.own_long[pid].add(day, c)
                self.lately[pid].add(day, ([c, c], [0, 1]), np.array([won, 1.0]))
                self.raw[pid][c] += 1
                self.wins[pid][c] += won
                self.role_players[r].add(pid)
            for k, (t, c) in enumerate((t, c) for kind, t, c in g["actions"] if kind == "ban"):
                self.team_ban[k >= 6][t].add(day, c)
                self.team_banned[k >= 6][red if t == blue else blue].add(day, c)
            for t in (blue, red):
                self.team_games[t].add(day, 0)
            for slot, (t, c) in enumerate(picks[:10]):
                if (t, c) in g["role_of"]:
                    self.team_slot_role[t].add(day, (slot, g["role_of"][t, c]))
            self.elo[blue] += 28 * over
            self.elo[red] -= 28 * over

    # ---- read side -------------------------------------------------------------------------------------------
    def alike(self, r, day):
        """Champion-to-champion similarity inside a role: do the same players play both?"""
        ids = list(self.role_players[r])
        if not ids:
            return np.zeros((self.n, self.n))
        u = np.stack([self.own_long[p].at(day) for p in ids])
        u = u / (u.sum(1, keepdims=True) + 3.0)
        norm = np.sqrt((u**2).sum(0)) + 1e-9
        s = (u.T @ u) / np.outer(norm, norm)
        np.fill_diagonal(s, 0.0)
        return s
