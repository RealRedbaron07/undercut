"""Train on 2025, then replay every 2026 draft one decision at a time without looking ahead.

python pipeline/backtest.py            # honest test: weights from 2025, scored on 2026
"""

from __future__ import annotations

import pickle
import time

import forecast as F
import numpy as np
from state import OUT, Book, damage_profile, load, series_list

WARMUP = 60  # series used only to fill the book before anything is learned
BAN_LEGAL_MIN = 0.0


def collect(ss, n, profile):
    """Walk through history once, writing down every decision and the evidence available at that moment."""
    book = Book(n, *profile)
    D = {k: dict(X=[], M=[], y=[], info=[]) for k in ("pre", "live", "who", "ban")}
    D["score"] = []  # one row per game: who was ahead in the series, and who won
    for si, s in enumerate(ss):
        if si >= WARMUP:
            sn = F.Snapshot(book, s)
            used, reb = np.zeros(n, bool), np.zeros(n, bool)
            prev_bans = {}
            D["score"] += score_rows(book, s)
            for g in s["games"]:
                teams = [g["blue"], g["red"]]
                pids = {t: [g["lineup"][t][r][0] for r in range(5)] for t in teams}
                tag = dict(
                    si=si, sid=s["series_id"], game=g["no"], date=s["date"], league=s["league"], event=s["event"]
                )
                free = ~used
                for t in teams:
                    for r in range(5):
                        M = sn.legal(pids[t][r], r, free)
                        D["pre"]["X"].append(F.what_pre(sn, pids[t][r], r, free, reb))
                        D["pre"]["M"].append(M)
                        D["pre"]["y"].append(g["lineup"][t][r][2])
                        D["pre"]["info"].append(
                            tag | dict(role=r, team=t, pid=pids[t][r], hist=sn.own(pids[t][r], r)[1].sum())
                        )
                gone, picks, slot, bans, nban = used.copy(), {t: [] for t in teams}, 0, {t: [] for t in teams}, 0
                for kind, t, c in g["actions"]:
                    o = teams[1 - teams.index(t)]
                    avail = ~gone
                    if kind == "pick":
                        r = g["role_of"].get((t, c))
                        e_post = F.role_posterior(sn, picks[o], pids[o])
                        if r is not None:
                            M = sn.legal(pids[t][r], r, avail)
                            D["live"]["X"].append(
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
                            )
                            D["live"]["M"].append(M)
                            D["live"]["y"].append(c)
                            D["live"]["info"].append(
                                tag
                                | dict(
                                    role=r,
                                    team=t,
                                    enemy=o,
                                    pid=pids[t][r],
                                    slot=slot,
                                    avail=avail,
                                    picks=(list(picks[t]), list(picks[o])),
                                    reb=reb.copy(),
                                    pids=(pids[t], pids[o]),
                                )
                            )
                        picks[t].append(c)
                        slot += 1
                    else:
                        D["ban"]["info"].append(
                            tag
                            | dict(
                                team=t,
                                enemy=o,
                                nban=nban,
                                avail=avail,
                                picks=(list(picks[t]), list(picks[o])),
                                reb=reb.copy(),
                                pids=(pids[t], pids[o]),
                                before=np.isin(np.arange(n), prev_bans.get(t, [])),
                                slot=slot,
                            )
                        )
                        D["ban"]["y"].append(c)
                        bans[t].append(c)
                        nban += 1
                    gone[c] = True
                for t in teams:
                    prev_bans[t] = prev_bans.get(t, []) + bans[t]
                    for r in range(5):
                        used[g["lineup"][t][r][2]] = True
                    for c in bans[t]:
                        reb[c] = True
        book.write(s)
    return D


def score_rows(book, s):
    """(year, best of, rating gap / 100, blue side, games ahead, won) per game, seen from the blue team of that game."""
    won, rows = {}, []
    best_of = int(s["format"].split("-")[-1])
    before = {t: book.elo[t] for t in (s["games"][0]["blue"], s["games"][0]["red"])}
    for g in s["games"]:
        b, r = g["blue"], g["red"]
        rows.append(
            (
                s["date"].year,
                best_of,
                (before[b] - before[r]) / 100,
                1.0,
                won.get(b, 0) - won.get(r, 0),
                float(g["winner"] == b),
            )
        )
        won[g["winner"]] = won.get(g["winner"], 0) + 1
    return rows


def replay(ss, n, w, profile, years=(2025, 2026)):
    """Second walk: use fitted WHAT weights to build WHO and BAN evidence and full next-pick forecasts."""
    book = Book(n, *profile)
    who = dict(X=[], M=[], y=[], info=[])
    ban = dict(X=[], M=[], y=[], info=[])
    steps = []
    for si, s in enumerate(ss):
        if si >= WARMUP and s["date"].year in years:
            sn = F.Snapshot(book, s)
            used, reb, prev = np.zeros(n, bool), np.zeros(n, bool), {}
            for g in s["games"]:
                teams = [g["blue"], g["red"]]
                pids = {t: [g["lineup"][t][r][0] for r in range(5)] for t in teams}
                gone, picks, slot, nban, bans = used.copy(), {t: [] for t in teams}, 0, 0, {t: [] for t in teams}
                for kind, t, c in g["actions"]:
                    o = teams[1 - teams.index(t)]
                    avail = ~gone
                    if kind == "pick":
                        post, e_post = F.role_posterior(sn, picks[t], pids[t]), F.role_posterior(sn, picks[o], pids[o])
                        is_open = np.clip(1 - post.sum(0), 0, 1) if len(post) else np.ones(5)
                        P = np.zeros((5, n))
                        for r in range(5):
                            M = sn.legal(pids[t][r], r, avail)
                            P[r] = F.softmax_masked(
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
                                M,
                            )
                        r = g["role_of"].get((t, c))
                        X = F.who_matrix(sn, t, slot, e_post, np.log(P.max(1) + 1e-3))
                        tag = dict(
                            sid=s["series_id"],
                            game=g["no"],
                            slot=slot,
                            team=t,
                            enemy=o,
                            date=s["date"],
                            league=s["league"],
                            role=r,
                            champ=c,
                        )
                        if r is not None:
                            who["X"].append(X)
                            who["M"].append(is_open > 0.02)
                            who["y"].append(r)
                            who["info"].append(tag)
                            steps.append(tag | dict(P=P, open=is_open, X=X))
                        picks[t].append(c)
                        slot += 1
                    else:
                        first = g["first_pick"] == t
                        theirs = team_wish(
                            sn, w, o, pids[o], avail, reb, slot, picks[o], picks[t], pids[t], g["no"], not first
                        )
                        mine = team_wish(
                            sn, w, t, pids[t], avail, reb, slot, picks[t], picks[o], pids[o], g["no"], first
                        )
                        ban["X"].append(
                            F.ban_matrix(sn, t, o, theirs, mine, np.isin(np.arange(n), prev.get(t, [])), avail)
                        )
                        ban["M"].append(avail & (sn.presence + theirs > 0.0005))
                        ban["y"].append(c)
                        ban["info"].append(
                            dict(
                                sid=s["series_id"],
                                game=g["no"],
                                nban=nban,
                                team=t,
                                enemy=o,
                                date=s["date"],
                                league=s["league"],
                                theirs=theirs[c],
                                best=np.sort(theirs)[::-1][:5].copy(),
                                champ=c,
                            )
                        )
                        bans[t].append(c)
                        nban += 1
                    gone[c] = True
                for t in teams:
                    prev[t] = prev.get(t, []) + bans[t]
                    for r in range(5):
                        used[g["lineup"][t][r][2]] = True
                    for c in bans[t]:
                        reb[c] = True
        book.write(s)
    return who, ban, steps


def team_wish(sn, w, team, pids, avail, reb, slot, allies, enemies, enemy_pids, game_no, first):
    """Chance that a team ends up with each champion in *this* draft if nobody interferes.

    One minus the chance that every open role passes on it. What a team looks at changes from its first pick to its
    last, so each role's forecast is averaged over the picks the team still has to make.
    """
    post, e_post = F.role_posterior(sn, allies, pids), F.role_posterior(sn, enemies, enemy_pids)
    is_open = np.clip(1 - post.sum(0), 0, 1) if len(post) else np.ones(5)
    left = F.picks_left(first, slot) or [2]
    miss = np.ones(sn.n)
    for r in range(5):
        if is_open[r] < 0.02:
            continue
        legal, laner = sn.legal(pids[r], r, avail), F.likely_laner(e_post, enemies, r)
        blend = np.zeros(sn.n)
        for phase in sorted(set(left)):
            at = 3 * phase  # any slot of that phase
            X = F.what_live(sn, team, pids[r], r, avail, reb, at, allies, enemies, laner)
            blend += left.count(phase) / len(left) * F.softmax_masked(X @ F.pick_weights(w, "live", game_no, at), legal)
        miss *= 1 - is_open[r] * blend
    return 1 - miss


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


def pack(d):
    return np.stack(d["X"]).astype(np.float32), np.stack(d["M"]), np.array(d["y"])


def ranks(P, M, y):
    n = np.arange(len(y))
    r = (P[n, y][:, None] < P).sum(1)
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


def main():
    t0 = time.time()
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n = len(champs)
    profile = damage_profile(players, champs)
    D = collect(ss, n, profile)
    w = {}
    for part, names in (("pre", F.WHAT_PRE), ("live", F.WHAT_LIVE)):
        X, M, y = pack(D[part])
        info = D[part]["info"]
        year, game = np.array([i["date"].year for i in info]), np.array([i["game"] for i in info])
        ok = M[np.arange(len(y)), y]
        learn, score = (year == 2025) & ok, year == 2026
        late = game >= F.LATE
        w[part] = [F.fit_choice(X[learn & q], M[learn & q], y[learn & q]) for q in (np.ones(len(y), bool), late)]
        stage = np.zeros(len(y), int)
        if part == "live":  # one more split, by phase of the draft; each slice leans on the fit above
            stage = np.array([F.phase_of(i["slot"]) for i in info])
            w[part] = [
                [
                    F.fit_choice(X[q], M[q], y[q], l2=40.0, toward=w[part][k])
                    for q in (learn & (late == bool(k)) & (stage == ph) for ph in range(3))
                ]
                for k in (0, 1)
            ]
        P = np.zeros(M.shape)
        for k in (0, 1):
            for ph in range(3):
                q = score & (late == bool(k)) & (stage == ph)
                if q.any():
                    P[q] = F.softmax_masked(
                        X[q] @ (w[part][k][ph] if part == "live" else w[part][k]).astype(np.float32), M[q]
                    )
        line(f"WHAT {part} (role known), 2026", ranks(P[score], M[score], y[score]), game[score])
        for k, when in enumerate(("Games 1-2", "Game 3 on")):
            for ph, v in enumerate(w[part][k] if part == "live" else [w[part][k]]):
                print(
                    f"    {when}" + (f", picks {('1-3', '4-6', '7-10')[ph]}" if part == "live" else ""),
                    {a: round(float(b), 2) for a, b in zip(names, v)},
                )
    w["score"] = fit_score(D["score"])
    who, ban, steps = replay(ss, n, w, profile)
    X, M, y = pack(who)
    yr = np.array([i["date"].year for i in who["info"]])
    ok = M[np.arange(len(y)), y]
    w["who"] = F.fit_choice(X[(yr == 2025) & ok], M[(yr == 2025) & ok], y[(yr == 2025) & ok])
    P = F.softmax_masked(X @ w["who"].astype(np.float32), M)
    te = yr == 2026
    print(
        "WHO  next role, 2026: top1",
        (P[te].argmax(1) == y[te]).mean().round(3),
        {a: round(float(b), 2) for a, b in zip(F.WHO, w["who"])},
    )
    # full next-pick forecast, role unknown
    rk, gm, sl = [], [], []
    for i, st in enumerate(steps):
        if st["date"].year != 2026:
            continue
        pi = P[i] * st["open"]
        pi = pi / pi.sum()
        pc = (pi[:, None] * st["P"]).sum(0)
        rk.append((pc > pc[st["champ"]]).sum())
        gm.append(st["game"])
        sl.append(st["slot"])
    rk, gm, sl = np.array(rk), np.array(gm), np.array(sl)
    line("NEXT PICK (role unknown), 2026", rk, gm)
    print("   by slot top5", {int(k): round(float((rk[sl == k] < 5).mean()), 2) for k in range(10)})
    Xb, Mb, yb = pack(ban)
    yr = np.array([i["date"].year for i in ban["info"]])
    ok = Mb[np.arange(len(yb)), yb]
    tr = (yr == 2025) & ok
    te = yr == 2026
    phase = np.array([i["nban"] >= 6 for i in ban["info"]])
    for ph, nm in ((False, "ban1"), (True, "ban2")):
        q = phase == ph
        w[nm] = F.fit_choice(Xb[tr & q], Mb[tr & q], yb[tr & q])
        Pb = F.softmax_masked(Xb[te & q] @ w[nm].astype(np.float32), Mb[te & q])
        gb = np.array([i["game"] for i in ban["info"]])[te & q]
        line(f"BAN phase {1 + ph}, 2026", ranks(Pb, Mb[te & q], yb[te & q]), gb)
        print("   ", {a: round(float(b), 2) for a, b in zip(F.BAN, w[nm])})
    (OUT / "backtest.pkl").write_bytes(pickle.dumps(dict(w=w, champs=champs, scores=SCORES)))
    print(f"{time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
