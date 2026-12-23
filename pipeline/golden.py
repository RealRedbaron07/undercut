"""Exact Python answers for a handful of real draft moments; web/tests/parity.test.ts must reproduce them."""

import pickle

import backtest as B
import forecast as F
import numpy as np
from export import rival_want
from state import OUT, WEB, Book, damage_profile, load, read_json, series_list, write_json

r6 = lambda a: [round(float(x), 9) for x in np.asarray(a).ravel()]


def main():
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n, profile = len(champs), damage_profile(players, champs)
    w = pickle.loads((OUT / "backtest.pkl").read_bytes())["w"]
    curve = read_json(WEB / "src" / "data" / "model.json")["open_curve"]
    want = {"3000378": [(1, 0), (2, 9), (4, 17)], "2958257": [(3, 13)], "2754338": []}
    want |= {ss[300]["series_id"]: [(1, 6)], ss[520]["series_id"]: [(2, 15)]}
    book, out = Book(n, *profile), []
    for s in ss:
        if s["series_id"] in want:
            sn = F.Snapshot(book, s)
            used, reb, prev, won, best_of = (
                np.zeros(n, bool),
                np.zeros(n, bool),
                {},
                {t: 0 for t in s["games"][0]["lineup"]},
                int(s["format"].split("-")[-1]),
            )
            for g in s["games"]:
                teams, first = [g["blue"], g["red"]], g["first_pick"]
                pids = {t: [g["lineup"][t][r][0] for r in range(5)] for t in teams}
                gone, picks, slot, bans = used.copy(), {t: [] for t in teams}, 0, {t: [] for t in teams}
                picked, banned = np.zeros(n, bool), np.zeros(n, bool)
                for step, (kind, t, c) in enumerate(g["actions"]):
                    if (g["no"], step) in want[s["series_id"]]:
                        o = teams[1 - teams.index(t)]
                        avail = ~gone
                        post, e_post = F.role_posterior(sn, picks[t], pids[t]), F.role_posterior(sn, picks[o], pids[o])
                        P = [
                            F.softmax_masked(
                                F.what_live(
                                    sn,
                                    t,
                                    pids[t][r],
                                    r,
                                    avail,
                                    reb,
                                    slot,
                                    picks[t],
                                    picks[o],
                                    F.likely_laner(e_post, picks[o], r),
                                )
                                @ F.pick_weights(w, "live", g["no"], slot),
                                sn.legal(pids[t][r], r, avail),
                            )
                            for r in range(5)
                        ]
                        role = g["role_of"].get((t, c))
                        fit = None
                        if kind == "pick" and role is not None:
                            laner = F.likely_laner(e_post, picks[o], role)
                            X = F.what_live(sn, t, pids[t][role], role, avail, reb, slot, picks[t], picks[o], laner)
                            fit = [role, F.fit_edge(X, F.pick_weights(w, "live", g["no"], slot), P[role], c)]
                        pre = [
                            F.softmax_masked(
                                F.what_pre(sn, pids[t][r], r, ~used, reb) @ F.pick_weights(w, "pre", g["no"]),
                                sn.legal(pids[t][r], r, ~used),
                            )
                            for r in range(5)
                        ]
                        who = F.who_matrix(sn, t, slot, e_post, np.log(np.max(P, 1) + 1e-3)) @ w["who"]
                        theirs, mine = (
                            B.team_wish(
                                sn, w, o, pids[o], avail, reb, slot, picks[o], picks[t], pids[t], g["no"], first == o
                            ),
                            B.team_wish(
                                sn, w, t, pids[t], avail, reb, slot, picks[t], picks[o], pids[o], g["no"], first == t
                            ),
                        )
                        bm = F.ban_matrix(sn, t, o, theirs, mine, np.isin(np.arange(n), prev.get(t, [])), avail)
                        now, later = rival_want(
                            sn,
                            book,
                            w,
                            curve,
                            teams,
                            pids,
                            picks,
                            used,
                            picked,
                            banned,
                            reb,
                            slot,
                            g["no"],
                            best_of,
                            won,
                            t,
                            o,
                            first == o,
                        )
                        played = F.chance_played(
                            (book.elo[t] - book.elo[o]) / 100, best_of, (won[t], won[o]), best_of, w["score"]
                        )
                        top = lambda v: [[int(i), round(float(v[i]), 9)] for i in np.argsort(-v)[:12]]
                        out.append(
                            dict(
                                series=s["series_id"],
                                game=g["no"],
                                step=step,
                                kind=kind,
                                team=t,
                                enemy=o,
                                open=r6(post.sum(0) if len(post) else np.zeros(5)),
                                live=[top(p) for p in P],
                                pre=[top(p) for p in pre],
                                who=r6(who),
                                ahead=[
                                    [
                                        round(float(v), 9)
                                        for v in F.look_ahead(
                                            sn, [(pids[x][r], r) for r in range(5) for x in teams], used, g["no"], 5, w
                                        )[k][0][::7]
                                    ]
                                    for k in range(5 - g["no"] + 1)
                                ],
                                theirs=top(theirs),
                                ban1=top(F.softmax_masked(bm @ w["ban1"], avail)),
                                ban2=top(F.softmax_masked(bm @ w["ban2"], avail)),
                                elo=[book.elo[t], book.elo[o]],
                                best_of=best_of,
                                score=[won[t], won[o]],
                                played=r6(played),
                                leave_now=top(now),
                                leave_later=top(later),
                                fit=fit,
                                form=r6(sn.form[[c]]),
                                syn=r6(sn.syn[c, :5]),
                            )
                        )
                    if kind == "pick":
                        picks[t].append(c)
                        slot += 1
                    else:
                        bans[t].append(c)
                    gone[c] = True
                    (picked if kind == "pick" else banned)[c] = True
                won[g["winner"]] += 1
                for t in teams:
                    prev[t] = prev.get(t, []) + bans[t]
                    for r in range(5):
                        used[g["lineup"][t][r][2]] = True
                    for c in bans[t]:
                        reb[c] = True
        book.write(s)
    write_json(WEB / "tests" / "golden.json", out)
    print(len(out), "golden states")


if __name__ == "__main__":
    main()
