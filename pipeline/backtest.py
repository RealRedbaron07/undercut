"""Train on 2025, then replay every 2026 draft one decision at a time without looking ahead.

python pipeline/backtest.py            # honest test: weights from 2025, scored on 2026
"""

from __future__ import annotations

import pickle
import time

import forecast as F
import numpy as np
from state import OUT, Book, background, load, series_list

WARMUP = 60  # series used only to fill the book before anything is learned


class Evidence:
    """Decisions of one kind: the clues for every champion (or role), which were possible, and what happened."""

    def __init__(self):
        self.X, self.M, self.y, self.info = [], [], [], []

    def add(self, X, M, y, **info):
        self.X.append(X.astype(np.float32))
        self.M.append(M)
        self.y.append(y)
        self.info.append(info)

    def arrays(self):
        return np.stack(self.X), np.stack(self.M), np.array(self.y)

    def column(self, name):
        return np.array([i[name] for i in self.info])


def snapshots(ss, n, profile, years=(2025, 2026), warmup=WARMUP):
    """Walk through history once: every series with the book as it was before it began."""
    book = Book(n, *profile)
    for si, s in enumerate(ss):
        if si >= warmup and s["date"].year in years:
            yield s, F.Snapshot(book, s), book
        book.write(s)


def collect(ss, n, profile):
    """What each role was going to play (before the draft) and did pick (during it), with the evidence at that moment."""
    pre, live, score = Evidence(), Evidence(), []
    for s, sn, book in snapshots(ss, n, profile):
        score += score_rows(book, s)
        tag = dict(sid=s["series_id"], day=s["day"], year=s["date"].year, league=s["league"])
        for start, g in F.kick_offs(s, n):
            for m in (start, start.flip()):
                for r in range(5):
                    pid, champ = m.our_players[r], g["lineup"][m.us][r][2]
                    pre.add(F.what_pre(sn, m, r), sn.legal(pid, r, m.open), champ, **tag, game=g["no"], slot=0, role=r)
        for d in F.decisions(s, n):
            if d.kind == "pick" and d.role is not None and d.game["drafted"]:
                m, r = d.at, d.role
                live.add(
                    F.what_live(sn, m, r),
                    sn.legal(m.our_players[r], r, m.open),
                    d.champ,
                    **tag,
                    game=m.game,
                    slot=m.slot,
                    role=r,
                    team=m.us,
                    hist=sn.habit(m.our_players[r], r).played.sum(),
                )
    return pre, live, score


def score_rows(book, s):
    """(year, best of, rating gap / 100, blue side, games ahead, won) per game, seen from the blue team of that game."""
    won, rows = {}, []
    before = {t: book.elo[t] for t in (s["games"][0]["blue"], s["games"][0]["red"])}
    for g in s["games"]:
        b, r = g["blue"], g["red"]
        gap, ahead = (before[b] - before[r]) / 100, won.get(b, 0) - won.get(r, 0)
        rows.append((s["date"].year, s["best_of"], gap, 1.0, ahead, float(g["winner"] == b)))
        won[g["winner"]] = won.get(g["winner"], 0) + 1
    return rows


def replay(ss, n, w, profile, years=(2025, 2026)):
    """Second walk, with the WHAT weights known: evidence for WHO picks next and for every BAN, and full next-pick forecasts."""
    who, ban, steps = Evidence(), Evidence(), []
    for s, sn, _ in snapshots(ss, n, profile, years):
        tag = dict(sid=s["series_id"], year=s["date"].year, league=s["league"])
        for d in F.decisions(s, n):
            m = d.at
            if not d.game["drafted"]:
                continue
            if d.kind == "ban":
                X, M = F.ban_matrix(sn, w, m, d.before)
                ban.add(X, M, d.champ, **tag, game=m.game, late=m.slot >= 6)
            elif d.role is not None:
                P, pull = (np.stack(v) for v in zip(*(F.forecast_role(sn, w, m, r) for r in range(5))))
                is_open = F.empty_roles(sn.roles(m.ours, m.our_players))
                who.add(F.who_matrix(sn, m, pull), is_open > 0.02, d.role, **tag, game=m.game)
                steps.append(dict(year=s["date"].year, game=m.game, slot=m.slot, champ=d.champ, P=P, open=is_open))
    return who, ban, steps


def fit_score(rows):
    """Does being ahead in a series say more than the ratings do? Only in best-of-fives, so the lead counts only there."""
    d = np.array(rows)
    X = np.c_[d[:, 2], d[:, 3], np.where(d[:, 1] == 5, d[:, 4], 0.0)]
    tr, y = d[:, 0] == 2025, d[:, 5]
    w = F.fit_logit(X[tr], y[tr])
    flat = F.fit_logit(X[tr][:, :2], y[tr])
    loss = lambda z: float(np.logaddexp(0, -(2 * y[~tr] - 1) * z).mean())
    SCORES["SERIES SCORE"] = dict(
        without=round(loss(X[~tr][:, :2] @ flat), 4), with_score=round(loss(X[~tr] @ w), 4), n=int((~tr).sum())
    )
    print(
        "SERIES SCORE, 2026 log-loss",
        SCORES["SERIES SCORE"],
        dict(elo=w[0].round(3), blue=w[1].round(3), lead=w[2].round(3)),
    )
    return dict(elo=float(w[0]), blue=float(w[1]), lead=float(w[2]))


def ranks(P, M, y):
    """How many champions the forecast preferred to the one that came; ties count against it."""
    n = np.arange(len(y))
    r = (P[n, y][:, None] <= P).sum(1) - 1
    return np.where(M[n, y], r, 999)


SCORES = {}


def line(name, r, game=None):
    SCORES[name.split(",")[0]] = {f"top{k}": round(100 * float((r < k).mean()), 1) for k in (1, 3, 5, 10)} | dict(
        n=len(r)
    )
    out = " ".join(f"top{k} {(r < k).mean():.3f}" for k in (1, 3, 5, 10))
    if game is not None:
        out += "  | top5 " + " ".join(f"G{g}:{(r[game == g] < 5).mean():.2f}" for g in range(1, 6))
    print(f"{name:38s} {out}", flush=True)


def show(names, weights):
    return {a: round(float(b), 2) for a, b in zip(names, weights)}


def fit_what(evidence, part, learn):
    """Weights for the WHAT model: by stage of the series, and for live picks also by phase of the draft."""
    X, M, y = evidence.arrays()
    late, phase = evidence.column("game") >= F.LATE, np.array([F.phase_of(k) for k in evidence.column("slot")])
    learn = learn & M[np.arange(len(y)), y]
    whole = [F.fit_choice(X[learn & q], M[learn & q], y[learn & q]) for q in (np.ones(len(y), bool), late)]
    if part == "pre":
        return whole
    # Each slice is small, so it leans on the fit above.
    return [
        [
            F.fit_choice(X[q], M[q], y[q], l2=40.0, toward=whole[k])
            for q in (learn & (late == bool(k)) & (phase == ph) for ph in range(3))
        ]
        for k in (0, 1)
    ]


def predict(evidence, w, part, rows):
    """Forecasts for the chosen rows."""
    X, M, _ = evidence.arrays()
    game, slot = evidence.column("game"), evidence.column("slot")
    weights = np.stack([F.pick_weights(w, part, game[i], slot[i]) for i in rows]).astype(np.float32)
    return F.softmax_masked(np.einsum("ncf,nf->nc", X[rows], weights), M[rows])


def main():
    t0 = time.time()
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n = len(champs)
    profile = background(players, champs)
    pre, live, score = collect(ss, n, profile)
    w = {}
    for part, names, evidence in (("pre", F.WHAT_PRE, pre), ("live", F.WHAT_LIVE, live)):
        year, game = evidence.column("year"), evidence.column("game")
        w[part] = fit_what(evidence, part, year == 2025)
        test = np.where(year == 2026)[0]
        _, M, y = evidence.arrays()
        line(f"WHAT {part} (role known), 2026", ranks(predict(evidence, w, part, test), M[test], y[test]), game[test])
        for k, when in enumerate(("Games 1-2", "Game 3 on")):
            for ph, v in enumerate(w[part][k] if part == "live" else [w[part][k]]):
                stage = f", picks {('1-3', '4-6', '7-10')[ph]}" if part == "live" else ""
                print(f"    {when}{stage}", show(names, v))
    w["score"] = fit_score(score)

    who, ban, steps = replay(ss, n, w, profile)
    X, M, y = who.arrays()
    year = who.column("year")
    learn = (year == 2025) & M[np.arange(len(y)), y]
    w["who"] = F.fit_choice(X[learn], M[learn], y[learn])
    P = F.softmax_masked(X @ w["who"].astype(np.float32), M)
    test = year == 2026
    print("WHO  next role, 2026: top1", (P[test].argmax(1) == y[test]).mean().round(3), show(F.WHO, w["who"]))

    # The full next-pick forecast, role unknown.
    rank = []
    for i in np.where(test)[0]:
        st = steps[i]
        role = P[i] * st["open"]
        p = (role / role.sum()) @ st["P"]
        rank.append((p >= p[st["champ"]]).sum() - 1)
    rank, game, slot = np.array(rank), who.column("game")[test], np.array([s["slot"] for s in steps])[test]
    line("NEXT PICK (role unknown), 2026", rank, game)
    print("   by slot top5", {int(k): round(float((rank[slot == k] < 5).mean()), 2) for k in range(10)})

    X, M, y = ban.arrays()
    year, late, game = ban.column("year"), ban.column("late"), ban.column("game")
    for phase, name in ((False, "ban1"), (True, "ban2")):
        q = late == phase
        learn, test = q & (year == 2025) & M[np.arange(len(y)), y], q & (year == 2026)
        w[name] = F.fit_choice(X[learn], M[learn], y[learn], l2=10.0)
        P = F.softmax_masked(X[test] @ w[name].astype(np.float32), M[test])
        line(f"BAN phase {1 + phase}, 2026", ranks(P, M[test], y[test]), game[test])
        print("   ", show(F.BAN, w[name]))
    (OUT / "backtest.pkl").write_bytes(pickle.dumps(dict(w=w, champs=champs, scores=SCORES)))
    print(f"{time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
