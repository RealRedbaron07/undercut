"""Ideas that sound right, put to the same question: does it make the next forecast better?

The first table changes one thing about the pick forecast, learns on the months before and is judged on the months after,
three times through 2025. 2026 stays out of it, because these are the choices it is there to check. The second table asks
in how many ways a champion's record can be read (by patch, by lane, by region) and which reading says most about who
wins. All of these questions came from Alp; most of the answers surprised one of us.

    python pipeline/tried.py     # about ten minutes; prints the tables in docs/METHODOLOGY.md, section 7
"""

from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import nullcontext
from itertools import pairwise
from unittest.mock import patch

import backtest as B
import numpy as np
import pandas as pd
import state
from beliefs import logit, points
from state import HALF_LIFE, OUT, Book, Decay, background, day_of, load, patch_number, series_list, write_json

HERE = ["NA", "LEC"]  # where Undercut is meant to be used
MONTHS = [day_of(pd.Timestamp(d, tz="UTC")) for d in ("2025-04-01", "2025-06-10", "2025-08-10", "2026-01-01")]


# ---------------------------------------------------------------------------------- does it forecast picks better?
def losses(ss, n, profile, school=None):
    """How surprised the forecast was by every North American and European pick from April 2025 on, and in which series."""
    _, live, _ = B.collect(ss, n, profile)
    _, _, y = live.arrays()
    day, league = live.column("day"), live.column("league")
    lesson = np.isin(league, school) if school else np.ones(len(y), bool)
    loss, series = [], []
    for start, end in pairwise(MONTHS):
        w = dict(live=B.fit_what(live, "live", (day < start) & lesson))
        rows = np.where((day >= start) & (day < end) & np.isin(league, HERE))[0]
        P = B.predict(live, w, "live", rows)
        loss.append(-np.log(P[np.arange(len(rows)), y[rows]] + 1e-4))
        series.append(live.column("sid")[rows])
    return np.concatenate(loss), np.concatenate(series)


def gain(built, other, series):
    """Average gain in log-loss from an idea, with its standard error. Picks of one series are not independent."""
    d = built - other
    _, which = np.unique(series, return_inverse=True)
    per_series = np.bincount(which, d - d.mean())
    return [round(float(v), 4) for v in (d.mean(), np.sqrt((per_series**2).sum()) / len(d))]


def picks(ss, n, profile):
    every = profile._replace(outside=[g._replace(fresh=[1.0] * 10) for g in profile.outside])
    thrice = patch.dict(state.POPULAR, top=state.POPULAR["west"])
    in_full = patch.object(state.Repeats, "weight", lambda *_: 1.0)
    ideas = [
        ("Leave the other leagues out", nullcontext(), [profile._replace(outside=[])]),
        ("Count what LCK and LPL pick three times, like North America and Europe", thrice, [profile]),
        ("Count every pick in full, also one player's fifth Azir in a row", in_full, [every]),
        ("Learn only from drafts in North America and Europe", nullcontext(), [profile, HERE]),
    ]
    built, series = losses(ss, n, profile)
    print(f"\nas built: log-loss {built.mean():.4f} over {len(built)} picks; above zero means the idea helps")
    out = dict(n=len(built), loss=round(float(built.mean()), 4), ideas={})
    for name, twist, how in ideas:
        with twist:
            out["ideas"][name] = gain(built, losses(ss, n, *how)[0], series)
        print(f"{name:75s} {out['ideas'][name][0]:+.4f} +- {out['ideas'][name][1]:.4f}", flush=True)
    return out


# ------------------------------------------------------------------------------ does it say more about who will win?
class Readings(Book):
    """The same book, keeping every champion's results beyond team strength in several ways at once."""

    def __init__(self, n, *profile):
        slow = HALF_LIFE["slow"]
        self.month, self.role = Decay((n, 2), 30.0), Decay((5, n, 2), slow)
        self.patch = defaultdict(lambda: np.zeros((n, 2)))
        self.league, self.menu = defaultdict(lambda: Decay((n, 2), slow)), defaultdict(lambda: Decay((5, n), 28.0))
        super().__init__(n, *profile)

    def learn(self, g):
        super().learn(g)
        seats, r = np.array(g.seats), np.arange(10) % 5
        seen = seats >= 0
        c, r = seats[seen], r[seen]
        for k, v in enumerate((np.where(np.arange(10) < 5, g.over, -g.over)[seen], np.ones(seen.sum()))):
            self.month.add(g.day, (c, k), v)
            self.role.add(g.day, (r, c, k), v)
            self.league[g.home].add(g.day, (c, k), v)
            np.add.at(self.patch[g.patch], (c, k), v)
        self.menu[g.home].add(g.day, (r, c))

    def readings(self, s):
        """Strength of every champion in every role, one table per way of reading the record."""
        day, now = s["day"], patch_number(s["games"][0]["patch"])
        rate = lambda v: np.broadcast_to(v[..., 0] / (v[..., 1] + 20.0), (5, self.n))
        past = sorted(p for p in self.patch if p <= now)
        fading = lambda half: sum(self.patch[p] * 0.5 ** (k / half) for k, p in enumerate(reversed(past)))
        ours = self.menu[s["league"]].at(day).ravel()
        likeness = lambda v: float(ours @ v / (np.linalg.norm(ours) * np.linalg.norm(v) + 1e-9))
        alike = sum(v.at(day) * likeness(self.menu[name].at(day).ravel()) for name, v in self.league.items())
        whole, lane = rate(self.strength.at(day)), self.role.at(day)
        return {
            "All leagues, fading over 150 days (used)": whole,
            "Fading over 30 days": rate(self.month.at(day)),
            "Only the patch being played": rate(self.patch[now]),
            "Each patch back counts half": rate(fading(1)),
            "Four patches back count half": rate(fading(4)),
            "Each lane on its own": rate(lane),
            "Each lane, leaning on the other lanes where it has few games": (lane[..., 0] + 60 * whole)
            / (lane[..., 1] + 60),
            "Leagues count by how alike their picks are to ours": rate(alike),
            "LCK, LPL and internationals only, fading over 45 days": rate(self.abroad.at(day)),
        }


def wins(ss, n, profile):
    book, rows = Readings(n, *profile), []
    for si, s in enumerate(ss):
        if si >= B.WARMUP:
            book.catch_up(s["day"])
            table, won = book.readings(s), Counter()
            elo = {t: book.elo[t] for t in (s["games"][0]["blue"], s["games"][0]["red"])}
            for g in s["games"]:
                b, r = g["blue"], g["red"]
                line = {t: [g["lineup"][t][q][2] for q in range(5)] for t in (b, r)}
                five = lambda v, t: v[np.arange(5), line[t]].sum()
                lead = (won[b] - won[r]) if s["best_of"] == 5 else 0
                known = dict(y=float(g["winner"] == b), blue=1.0, elo=(elo[b] - elo[r]) / 100, lead=lead)
                rows.append(known | {k: five(v, b) - five(v, r) for k, v in table.items()})
                won[g["winner"]] += 1
        book.write(s)
    m = pd.DataFrame(rows)
    print(f"\nwin-rate points for a clearly stronger draft, over {len(m)} games [90% interval]")
    out = dict(n=len(m), readings={})
    for k in m.columns[4:]:
        b, se = logit(["blue", "elo", "lead", "z"], m.assign(z=m[k] / m[k].std()))
        out["readings"][k] = [*points(b["z"], se["z"]), round(float(b["z"] / se["z"]), 1)]
        print(f"{k:75s} {out['readings'][k][:3]}  t = {out['readings'][k][3]}")
    return out


def main():
    games, drafts, players, champs = load()
    ss, profile = series_list(games, drafts, players, champs), background(players, champs)
    n = len(champs)
    out = dict(wins=wins(ss, n, profile), picks=picks([s for s in ss if s["date"].year == 2025], n, profile))
    write_json(OUT / "tried.json", out, indent=1)


if __name__ == "__main__":
    main()
