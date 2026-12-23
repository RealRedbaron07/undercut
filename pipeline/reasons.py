"""What the forecasts lean on: take one kind of evidence away, learn again, and see how much worse 2026 gets.

python pipeline/reasons.py     # about three minutes; writes data/derived/reasons.json
"""

from __future__ import annotations

import pickle

import backtest as B
import forecast as F
import numpy as np
from state import OUT, background, load, series_list, write_json

PICKS = {  # kinds of evidence, by the clues that carry them
    "team": ["synergy", "partner"],
    "answer": ["lane", "versus"],
    "meta": ["hot", "contested"],
    "player": ["pool", "winning", "targeted"],
    "abroad": ["abroad"],
    "deny": ["wanted"],
    "timing": ["timing"],
    "balance": ["balance"],
}
BOARD = ["their_pick", "their_roles", "own_pick"]  # what can be read off the draft in front of you


def score(P, M, y):
    """(log-loss, top 1, top 5)"""
    r, chance = B.ranks(P, M, y), P[np.arange(len(y)), y]
    return [round(float(v), 4) for v in (-np.log(chance + 1e-4).mean(), 100 * (r < 1).mean(), 100 * (r < 5).mean())]


def voices(evidence, w, rows):
    """How far each kind of evidence spreads the realistic champions apart, by game and pick number.

    One number per stage: the typical distance, in units of the forecast, that a kind of evidence puts between the 15
    champions that are in the running. What does not tell them apart has no say, however large its weight.
    """
    X, _, _ = evidence.arrays()
    P = B.predict(evidence, w, "live", rows)
    game, slot = evidence.column("game")[rows], evidence.column("slot")[rows]
    stage = np.where(game >= F.LATE, 3, 0) + np.array([F.phase_of(k) for k in slot])
    out = {}
    for name, clues in (("popular", PICKS["meta"]), ("fit", F.CONTEXT), ("player", PICKS["player"])):
        at = [F.WHAT_LIVE.index(k) for k in clues]
        spread = []
        for k, i in enumerate(rows):
            weights = F.pick_weights(w, "live", game[k], slot[k])
            running = np.argsort(-P[k])[: F.STARS["rivals"]]
            spread.append((X[i][running][:, at] @ weights[at]).std())
        out[name] = [round(float(np.mean(np.array(spread)[stage == s])), 3) for s in range(6)]
    return out


def main():
    games, drafts, players, champs = load()
    ss, profile = series_list(games, drafts, players, champs), background(players, champs)
    _, live, _ = B.collect(ss, len(champs), profile)
    X, M, y = live.arrays()
    year = live.column("year")
    test = np.where(year == 2026)[0]
    w = pickle.loads((OUT / "backtest.pkl").read_bytes())["w"]
    out = dict(picks={}, bans={}, stages=voices(live, w, test))
    print("stages", out["stages"])
    for name, clues in ({"all": []} | PICKS).items():
        at = [F.WHAT_LIVE.index(k) for k in clues]
        live.X = [np.delete(x, at, 1) for x in X] if at else list(X)
        without = dict(live=B.fit_what(live, "live", year == 2025))
        out["picks"][name] = score(B.predict(live, without, "live", test), M[test], y[test])
        print("picks without", name, out["picks"][name], flush=True)

    _, ban, _ = B.replay(ss, len(champs), w, profile)
    X, M, y = ban.arrays()
    year, late = ban.column("year"), ban.column("late")
    board = [F.BAN.index(k) for k in BOARD]
    keep = {"all": range(len(F.BAN)), "no board": [i for i in range(len(F.BAN)) if i not in board], "board only": board}
    for phase, name in ((False, "first three"), (True, "last two")):
        learn, test = (late == phase) & (year == 2025), (late == phase) & (year == 2026)
        learn &= M[np.arange(len(y)), y]
        for which, at in keep.items():
            Z = X[:, :, list(at)]
            v = F.fit_choice(Z[learn], M[learn], y[learn], l2=10.0)
            P = F.softmax_masked(Z[test] @ v.astype(np.float32), M[test])
            out["bans"][f"{name}, {which}"] = score(P, M[test], y[test])
            print("bans:", name, which, out["bans"][f"{name}, {which}"], flush=True)
    write_json(OUT / "reasons.json", out, indent=1)


if __name__ == "__main__":
    main()
