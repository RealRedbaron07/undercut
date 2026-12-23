"""Exact Python answers for a handful of real draft moments; web/tests/parity.test.ts must reproduce them."""

import pickle
from collections import Counter

import backtest as B
import forecast as F
import numpy as np
from export import rival_want, seats_of
from state import OUT, WEB, background, load, read_json, series_list, write_json


def numbers(v):
    return [round(float(x), 9) for x in np.asarray(v).ravel()]


def top(v, k=12):
    return [[int(i), round(float(v[i]), 9)] for i in np.argsort(-v)[:k]]


def answers(sn, book, w, curve, d, best_of, won):
    """Everything both engines should agree on at one moment."""
    m = d.at
    P, pull = zip(*(F.forecast_role(sn, w, m, r) for r in range(5)))
    who = F.softmax_masked(
        F.who_matrix(sn, m, np.array(pull)) @ w["who"], F.empty_roles(sn.roles(m.ours, m.our_players)) > 0.02
    )
    X, legal = F.ban_matrix(sn, w, m, d.before)
    now, later = rival_want(sn, book, w, curve, d, best_of, won)
    used = ~m.open.copy()
    used[[c for _, _, c in d.game["actions"][: d.step]]] = False  # burned in earlier games only
    before = m._replace(open=~used)
    fit = None
    if d.kind == "pick" and d.role is not None:
        clues, weights = F.what_live(sn, m, d.role), F.pick_weights(w, "live", m.game, m.slot)
        edges = [F.edge(v, P[d.role], d.champ) for v in (F.fit_of(clues, weights), sn.strength)]
        fit = [d.role, *numbers(edges)]
    return dict(
        game=m.game,
        step=d.step,
        kind=d.kind,
        team=m.us,
        enemy=m.them,
        open=numbers(F.empty_roles(sn.roles(m.ours, m.our_players))),
        live=[top(p) for p in P],
        pre=[
            top(
                F.softmax_masked(
                    F.what_pre(sn, before, r) @ F.pick_weights(w, "pre", m.game), sn.legal(pid, r, before.open)
                )
            )
            for r, pid in enumerate(m.our_players)
        ],
        who=numbers(who),
        theirs=top(F.team_wish(sn, w, m.flip())),
        ban=top(F.softmax_masked(X @ w["ban2" if m.slot >= 6 else "ban1"], legal)),
        ahead=[numbers(start[::7]) for start, _ in F.look_ahead(sn, seats_of(d.game), used, m.game, 5, w)],
        elo=numbers([book.elo[m.us], book.elo[m.them]]),
        best_of=best_of,
        score=[won[m.us], won[m.them]],
        played=numbers(
            F.chance_played(
                (book.elo[m.us] - book.elo[m.them]) / 100, best_of, (won[m.us], won[m.them]), best_of, w["score"]
            )
        ),
        leave_now=top(now),
        leave_later=top(later),
        fit=fit,
        strength=numbers(sn.strength[::9]),
        abroad=numbers(sn.abroad[::9]),
        with_first=numbers(sn.drafted_with(3, d.champ, 4)[::9]),
        into_first=numbers(sn.drafted_into(0, d.champ, 0)[::9]),
    )


def main():
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n, profile = len(champs), background(players, champs)
    w = pickle.loads((OUT / "backtest.pkl").read_bytes())["w"]
    curve = read_json(WEB / "src" / "data" / "model.json")["open_curve"]
    # (game, step): bans and picks early and late in a draft, first and last games, both seasons, four leagues.
    want = {"3000378": [(1, 0), (2, 9), (4, 17)], "2958257": [(3, 13)]}
    want |= {ss[300]["series_id"]: [(1, 6), (2, 14)], ss[520]["series_id"]: [(2, 15)]}
    out = []
    for s, sn, book in B.snapshots(ss, n, profile):
        if s["series_id"] not in want:
            continue
        won, winners = Counter(), {g["no"]: g["winner"] for g in s["games"]}
        for d in F.decisions(s, n):
            if (d.at.game, d.step) in want[s["series_id"]]:
                won = Counter(t for no, t in winners.items() if no < d.at.game)
                out.append(dict(series=s["series_id"]) | answers(sn, book, w, curve, d, s["best_of"], won))
    write_json(WEB / "tests" / "golden.json", out)
    print(len(out), "golden states")


if __name__ == "__main__":
    main()
