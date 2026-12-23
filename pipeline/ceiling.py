"""How much accuracy does the readable model give up?

Trains gradient-boosted trees on exactly the same evidence, plus role, game number, draft slot and history, which the
trees may combine in any way they like. Same split: 2025 to learn, 2026 to score. If the trees were far ahead, the
readable softmax in forecast.py would be the wrong choice.

    python pipeline/ceiling.py     # about two minutes; writes data/derived/ceiling.json
"""

from __future__ import annotations

import backtest as B
import lightgbm as lgb
import numpy as np
from state import OUT, damage_profile, load, series_list, write_json

PARAMS = dict(
    learning_rate=0.04,
    num_leaves=31,
    min_data_in_leaf=200,
    feature_fraction=0.7,
    bagging_fraction=0.8,
    bagging_freq=1,
    lambda_l2=5,
    verbosity=-1,
    num_threads=2,
    seed=7,
)


def rows(X, M, y, extra, pick):
    """One line per legal champion per decision."""
    A, hit, size = [], [], []
    for i in pick:
        legal = np.where(M[i])[0]
        A.append(np.c_[X[i][legal], np.repeat(extra[i][None], len(legal), 0)])
        hit.append(legal == y[i])
        size.append(len(legal))
    return np.concatenate(A).astype(np.float32), np.concatenate(hit).astype(int), size


def main():
    games, drafts, players, champs = load()
    D = B.collect(series_list(games, drafts, players, champs), len(champs), damage_profile(players, champs))
    X, M, y = B.pack(D["live"])
    info = D["live"]["info"]
    extra = np.array([[i["role"], i["game"], i["slot"], i.get("hist", 0)] for i in info], dtype=np.float32)
    year = np.array([i["date"].year for i in info])
    ok = M[np.arange(len(y)), y]
    learn, score = np.where((year == 2025) & ok)[0], np.where(year == 2026)[0]
    A, hit, size = rows(X, M, y, extra, learn)
    At, _, size_t = rows(X, M, y, extra, score)
    out = {}
    for name, objective, rounds in (("ranker", "lambdarank", 260), ("classifier", "binary", 300)):
        data = lgb.Dataset(A, hit, group=size if objective == "lambdarank" else None)
        s = lgb.train(
            PARAMS
            | dict(objective=objective)
            | (dict(lambdarank_truncation_level=8) if objective == "lambdarank" else {}),
            data,
            rounds,
        ).predict(At)
        rank, k = [], 0
        for i, n in zip(score, size_t):
            legal, mine = np.where(M[i])[0], s[k : k + n]
            rank.append((mine > mine[legal == y[i]][0]).sum() if ok[i] else 999)
            k += n
        rank = np.array(rank)
        out[name] = dict(
            top1=round(100 * float((rank < 1).mean()), 1), top5=round(100 * float((rank < 5).mean()), 1), n=len(rank)
        )
        print(name, out[name], flush=True)
    write_json(OUT / "ceiling.json", out)


if __name__ == "__main__":
    main()
