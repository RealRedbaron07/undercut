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

OWN_HALF_LIFE = 45.0  # days: how quickly a player's own pick history goes stale
META_HALF_LIFE = 14.0  # days: pro meta moves with the two-week patch cycle
LONG_HALF_LIFE = 150.0  # days: used for slow facts (which roles a champion can fill, who plays alike)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, value, **options) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, **options), encoding="utf-8")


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


def load():
    games = pd.read_parquet(OUT / "games.parquet")
    drafts = pd.read_parquet(OUT / "drafts.parquet")
    players = pd.read_parquet(OUT / "players_roles.parquet")
    games["date"] = pd.to_datetime(games.scheduled)
    games = games[games.winner.notna()].sort_values(["date", "series_id", "game_no"]).reset_index(drop=True)
    players = players.merge(games[KEY].assign(year=games.date.dt.year), on=KEY, how="left")
    champs = sorted(
        (set(drafts.champion) | set(players.champion.dropna())) - {""}
    )  # one abandoned LCK series has a nameless pick
    return games, drafts, players, champs


def load_outside():
    """Matches from other leagues, champions only (pipeline/outside.py). Optional: without them this is empty."""
    path = OUT / "outside.parquet"
    return list(pd.read_parquet(path).itertuples(index=False)) if path.exists() else []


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
            event=first.event,
            stage=first.stage,
            format=first.format,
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
    """A counter whose contents fade with a half-life; updated lazily, only when touched."""

    def __init__(self, shape, half_life):
        self.v = np.zeros(shape)
        self.hl = half_life
        self.t = None

    def at(self, now):
        if self.t is None or now <= self.t:
            return self.v
        return self.v * 0.5 ** ((now - self.t).total_seconds() / 86400 / self.hl)

    def add(self, now, idx, amount=1.0):
        self.v = self.at(now)
        self.t = max(now, self.t) if self.t is not None else now
        np.add.at(self.v, idx, amount)


class Book:
    def __init__(self, n, phys=None, weight=None, outside=()):
        self.n = n
        self.outside, self.outside_read = outside, 0  # in time order; read up to the moment we are looking at
        self.phys = np.full(n, 0.55) if phys is None else phys  # physical share of each champion's damage
        self.weight = np.full(n, 0.2) if weight is None else weight  # typical share of team damage
        self.own = defaultdict(lambda: Decay(n, OWN_HALF_LIFE))
        self.own_long = defaultdict(lambda: Decay(n, LONG_HALF_LIFE))
        self.raw = defaultdict(lambda: np.zeros(n))
        self.wins = defaultdict(lambda: np.zeros(n))
        self.last = defaultdict(dict)
        self.meta = Decay((5, n), META_HALF_LIFE)
        self.league = defaultdict(lambda: Decay((5, n), META_HALF_LIFE * 2))
        self.fill = Decay((5, n), LONG_HALF_LIFE)
        self.presence = Decay(n, META_HALF_LIFE)
        self.meta_ban = Decay(n, META_HALF_LIFE)
        self.n_games = Decay(1, META_HALF_LIFE)
        self.team_ban = defaultdict(lambda: Decay(n, OWN_HALF_LIFE))
        self.team_banned = defaultdict(lambda: Decay(n, OWN_HALF_LIFE))  # bans aimed at this team
        self.team_games = defaultdict(lambda: Decay(1, OWN_HALF_LIFE))
        self.slot_role = Decay((10, 5), 60.0)
        self.team_slot_role = defaultdict(lambda: Decay((10, 5), 60.0))
        self.pair = Decay((n, n), LONG_HALF_LIFE)
        self.versus = Decay((n, n), LONG_HALF_LIFE)
        self.pick_all = Decay(n, LONG_HALF_LIFE)
        self.long_games = Decay(1, LONG_HALF_LIFE)
        self.role_players = [set() for _ in range(5)]
        self.elo = defaultdict(lambda: 1500.0)
        self.form = Decay((n, 2), 60.0)  # [wins above expectation, games]
        self.meta_fast = Decay((5, n), 6.0)  # what changed this week
        self.league_fast = defaultdict(lambda: Decay((5, n), 10.0))
        self.lane = Decay((5, n, n), LONG_HALF_LIFE)  # who gets drafted into whom, per role
        self.phase = Decay((n, 3), 90.0)  # is this an early pick or something held back?
        self.phase_all = Decay(3, 90.0)

    def catch_up(self, now):
        """Read every outside match that started before `now`."""
        while self.outside_read < len(self.outside) and self.outside[self.outside_read].date < now:
            self.write_outside(self.outside[self.outside_read])
            self.outside_read += 1

    def write_outside(self, g):
        """What another league says about champions. Nothing about players or teams, and no result."""
        now, sides = g.date, [[int(c) for c in g.blue], [int(c) for c in g.red]]
        role = {}
        for cs in sides:
            for r, c in enumerate(cs):
                if c < 0:
                    continue
                role[c] = r
                self.meta.add(now, (r, c))
                self.meta_fast.add(now, (r, c))
                self.fill.add(now, (r, c))
                self.pick_all.add(now, c)
                for b in cs:
                    if b >= 0 and b != c:
                        self.pair.add(now, (c, b))
        for r in range(5):
            a, b = sides[0][r], sides[1][r]
            if a >= 0 and b >= 0:
                self.lane.add(now, (r, a, b))
                self.lane.add(now, (r, b, a))
        for a in sides[0]:
            for b in sides[1]:
                if a >= 0 and b >= 0:
                    self.versus.add(now, (a, b))
                    self.versus.add(now, (b, a))
        self.n_games.add(now, 0)
        self.long_games.add(now, 0)
        for c in g.bans:
            if c >= 0:
                self.presence.add(now, c)
                self.meta_ban.add(now, c)
        for slot, c in enumerate(g.picks):
            if c < 0:
                continue
            self.presence.add(now, c)
            self.phase.add(now, (c, phase_of(slot)))
            self.phase_all.add(now, phase_of(slot))
            if c in role:
                self.slot_role.add(now, (slot, role[c]))

    def write(self, s):
        now = s["date"]
        self.catch_up(now)
        for g in s["games"]:
            for team, line in g["lineup"].items():
                for r, (pid, _, c) in line.items():
                    self.own[pid].add(now, c)
                    self.own_long[pid].add(now, c)
                    self.raw[pid][c] += 1
                    self.wins[pid][c] += team == g["winner"]
                    self.last[pid][c] = now
                    self.meta.add(now, (r, c))
                    self.meta_fast.add(now, (r, c))
                    self.league_fast[s["league"]].add(now, (r, c))
                    self.league[s["league"]].add(now, (r, c))
                    self.fill.add(now, (r, c))
                    self.role_players[r].add(pid)
                cs = [c for _, _, c in line.values()]
                self.pick_all.add(now, np.array(cs))
                for a in cs:
                    for b in cs:
                        if a != b:
                            self.pair.add(now, (a, b))
                self.team_games[team].add(now, 0)
            for r in range(5):
                a, b = g["lineup"][g["blue"]][r][2], g["lineup"][g["red"]][r][2]
                self.lane.add(now, (r, a, b))
                self.lane.add(now, (r, b, a))
            blue, red = [[c for _, _, c in g["lineup"][t].values()] for t in (g["blue"], g["red"])]
            for a in blue:
                for b in red:
                    self.versus.add(now, (a, b))
                    self.versus.add(now, (b, a))
            self.n_games.add(now, 0)
            self.long_games.add(now, 0)
            slot = 0
            for kind, team, c in g["actions"]:
                self.presence.add(now, c)
                if kind == "ban":
                    other = g["red"] if team == g["blue"] else g["blue"]
                    self.meta_ban.add(now, c)
                    self.team_ban[team].add(now, c)
                    self.team_banned[other].add(now, c)
                else:
                    r = g["role_of"].get((team, c))
                    self.phase.add(now, (c, phase_of(slot)))
                    self.phase_all.add(now, phase_of(slot))
                    if r is not None and slot < 10:
                        self.slot_role.add(now, (slot, r))
                        self.team_slot_role[team].add(now, (slot, r))
                    slot += 1
            eb, er = self.elo[g["blue"]], self.elo[g["red"]]
            p = 1 / (1 + 10 ** (-(eb - er + 25) / 400))
            y = float(g["winner"] == g["blue"])
            for c in blue:
                self.form.add(now, (np.array([c, c]), np.array([0, 1])), np.array([y - p, 1.0]))
            for c in red:
                self.form.add(now, (np.array([c, c]), np.array([0, 1])), np.array([p - y, 1.0]))
            self.elo[g["blue"]] = eb + 28 * (y - p)
            self.elo[g["red"]] = er - 28 * (y - p)

    # ---- read side -------------------------------------------------------------------------------------------
    def alike(self, r, now):
        """Champion-to-champion similarity inside a role: do the same players play both?"""
        ids = list(self.role_players[r])
        if not ids:
            return np.zeros((self.n, self.n))
        u = np.stack([self.own_long[p].at(now) for p in ids])
        u = u / (u.sum(1, keepdims=True) + 3.0)
        norm = np.sqrt((u**2).sum(0)) + 1e-9
        s = (u.T @ u) / np.outer(norm, norm)
        np.fill_diagonal(s, 0.0)
        return s
