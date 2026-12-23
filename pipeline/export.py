"""Freeze everything the browser needs.

web/public/data/drafts.json   compact draft history (git-ignored; built from the GRID clone, shipped only with the hosted demo)
web/src/data/model.json       fitted weights and calibration
web/src/data/backtest.json    what the 2026 test showed
web/tests/golden.json         a few exact Python answers, so the TypeScript port can be checked digit by digit (git-ignored)
"""

from __future__ import annotations

import json
import pickle
from collections import Counter, defaultdict

import backtest as B
import forecast as F
import numpy as np
import pandas as pd
from champions import classes
from scipy.optimize import minimize
from state import KEY, OUT, ROLES, WEB, Book, background, load, read_json, series_list, write_json

LEAGUES = ["NA", "LEC", "LCK", "BR"]
SHORT = {
    "Cloud9 Kia": "C9",
    "Cloud9": "C9",
    "Team Liquid Alienware": "TL",
    "Team Liquid": "TL",
    "LYON": "LYON",
    "FlyQuest": "FLY",
    "Sentinels": "SEN",
    "Shopify Rebellion": "SR",
    "Dignitas": "DIG",
    "Disguised": "DSG",
    "100 Thieves": "100",
    "Gen.G": "GEN",
    "Gen.G Esports": "GEN",
    "T1": "T1",
    "Hanwha Life Esports": "HLE",
    "KT Rolster": "KT",
    "kt Rolster": "KT",
    "Dplus KIA": "DK",
    "Dplus Kia": "DK",
    "G2 Esports": "G2",
    "Fnatic": "FNC",
    "Karmine Corp": "KC",
    "Movistar KOI": "MKOI",
    "Team Vitality": "VIT",
    "Team BDS": "BDS",
    "SK Gaming": "SK",
    "GIANTX": "GX",
    "Team Heretics": "TH",
    "Rogue": "RGE",
    "Natus Vincere": "NAVI",
}
DDRAGON = {
    "Wukong": "MonkeyKing",
    "Renata Glasc": "Renata",
    "Nunu & Willump": "Nunu",
    "LeBlanc": "Leblanc",
    "K'Sante": "KSante",
    "Kai'Sa": "Kaisa",
    "Kha'Zix": "Khazix",
    "Cho'Gath": "Chogath",
    "Vel'Koz": "Velkoz",
    "Bel'Veth": "Belveth",
    "Kog'Maw": "KogMaw",
    "Rek'Sai": "RekSai",
    "Dr. Mundo": "DrMundo",
}


def key_of(name):
    return DDRAGON.get(name, "".join(ch for ch in name if ch.isalnum()))


def shorten(name):
    if name in SHORT:
        return SHORT[name]
    words = [w for w in name.replace(".", " ").split() if w.lower() not in ("esports", "gaming", "team")]
    return (words[0][:4] if len(words) == 1 else "".join(w[0] for w in words[:3])).upper()


def compact(ss, champs, profile):
    macro = pd.read_parquet(OUT / "macro.parquet").set_index(KEY + ["team_id"])
    teams, players, events = {}, {}, []
    series = []
    for s in ss:
        ev = (s["event"], s["stage"])
        if ev not in events:
            events.append(ev)
        games = []
        for g in s["games"]:
            teams[g["blue"]], teams[g["red"]] = g["blue_name"], g["red_name"]
            row = [
                g["game_id"],
                g["no"],
                g["patch"],
                g["blue"],
                g["red"],
                int(g["first_pick"] == g["blue"]),
                int(g["winner"] == g["blue"]),
                int(g["seconds"] or 0),
            ]
            for t in (g["blue"], g["red"]):
                line = []
                for r in range(5):
                    pid, name, c = g["lineup"][t][r]
                    players[pid] = name
                    line += [pid, c]
                row.append(line)
            row.append([c * 4 + (2 if k == "pick" else 0) + int(t == g["blue"]) for k, t, c in g["actions"]])
            for t in (g["blue"], g["red"]):
                k = (s["series_id"], s["session"], g["game_id"], t)
                if k in macro.index:
                    x = macro.loc[k]
                    f = lambda v, d=0: None if pd.isna(v) else round(float(v), d)
                    row.append(
                        [
                            f(100 * x.top),
                            f(100 * x.mid),
                            f(100 * x.bot),
                            f(100 * x.invade),
                            {"top": 0, "mid": 1, "bot": 2}.get(x.start),
                            *[f(x.get(f"first_{o}")) for o in ("dragon", "grubs", "herald", "tower")],
                            *[f(x.get(f"gank_{r}")) or 0 for r in ROLES],
                            *[f(x.get(f"gd15_{r}")) for r in ROLES],
                        ]
                    )
                else:
                    row.append(None)
            games.append(row)
        series.append(
            [
                s["series_id"],
                s["date"].strftime("%Y-%m-%dT%H:%MZ"),
                LEAGUES.index(s["league"]) if s["league"] in LEAGUES else 0,
                events.index(ev),
                int(s["format"].split("-")[-1]),
                games,
            ]
        )
    phys, weight = profile.phys, profile.weight
    return dict(
        champs=[
            [c, key_of(c), round(float(p), 3), round(float(w), 9), "/".join(classes(c))]
            for c, p, w in zip(champs, phys, weight)
        ],
        teams={k: [v, shorten(v)] for k, v in teams.items()},
        players=players,
        events=events,
        leagues=LEAGUES,
        series=series,
        outside=[
            [int(g.date.timestamp() // 60), [int(c) for part in (g.blue, g.red, g.bans, g.picks) for c in part]]
            for g in profile.outside
        ],
    )


def stale_vs_live(ss, n, w, profile):
    """Top-5 hit rate per game number: the list you printed before the series, versus Undercut at the moment of the pick."""
    book, hist, rows = Book(n, *profile), defaultdict(list), []
    for si, s in enumerate(ss):
        test = s["date"].year == 2026
        sn = F.Snapshot(book, s) if si >= B.WARMUP else None
        used, reb = np.zeros(n, bool), np.zeros(n, bool)
        printed = {}
        for g in s["games"]:
            teams = [g["blue"], g["red"]]
            pids = {t: [g["lineup"][t][r][0] for r in range(5)] for t in teams}
            for t in teams:
                for pid in pids[t]:
                    if pid not in printed:
                        cnt = Counter()
                        for d, c in hist[pid]:
                            cnt[c] += 0.5 ** ((s["date"] - d).days / 45)
                        printed[pid] = {c for c, _ in cnt.most_common(5)}
            gone, picks, slot = used.copy(), {t: [] for t in teams}, 0
            for kind, t, c in g["actions"]:
                o = teams[1 - teams.index(t)]
                if kind == "pick":
                    r = g["role_of"].get((t, c))
                    pid = pids[t][r] if r is not None else None
                    if r is not None and len(hist[pid]) >= 20 and s["format"] != "best-of-1":
                        hit = None
                        if test:
                            e_post = F.role_posterior(sn, picks[o], pids[o])
                            M = sn.legal(pid, r, ~gone)
                            P = F.softmax_masked(
                                F.what_live(
                                    sn,
                                    t,
                                    pid,
                                    r,
                                    ~gone,
                                    reb,
                                    slot,
                                    picks[t],
                                    picks[o],
                                    F.likely_laner(e_post, picks[o], r),
                                )
                                @ F.pick_weights(w, "live", g["no"], slot),
                                M,
                            )
                            hit = bool(M[c] and (P[c] < P).sum() < 5)
                        rows.append((test, g["no"], r, c in printed[pid], hit))
                    picks[t].append(c)
                    slot += 1
                gone[c] = True
            for t in teams:
                for r in range(5):
                    used[g["lineup"][t][r][2]] = True
            for kind, _, c in g["actions"]:
                if kind == "ban":
                    reb[c] = True
        for g in s["games"]:
            for t in g["lineup"]:
                for r in range(5):
                    hist[g["lineup"][t][r][0]].append((s["date"], g["lineup"][t][r][2]))
        book.write(s)
    d = pd.DataFrame(rows, columns=["test", "game", "role", "printed", "live"])
    allp, t26 = d.groupby("game").printed.agg(["mean", "size"]), d[d.test]
    return dict(
        all_seasons=dict(printed=[round(100 * v, 1) for v in allp["mean"]], n=allp["size"].tolist()),
        season_2026=dict(
            printed=[round(100 * v, 1) for v in t26.groupby("game").printed.mean()],
            live=[round(100 * v, 1) for v in t26.groupby("game").live.mean()],
            n=t26.groupby("game").size().tolist(),
        ),
    )


def burn(ss):
    """Share of picks that are a familiar champion (3+ earlier stage games), by role and game number, best-of-fives only."""
    seen, total, rows = Counter(), Counter(), []
    for s in ss:
        for g in s["games"]:
            for t in g["lineup"]:
                for r in range(5):
                    pid, _, c = g["lineup"][t][r]
                    if total[pid] >= 20 and s["format"] == "best-of-5":
                        rows.append((g["no"], r, seen[pid, c] >= 3))
        for g in s["games"]:
            for t in g["lineup"]:
                for r in range(5):
                    pid, _, c = g["lineup"][t][r]
                    seen[pid, c] += 1
                    total[pid] += 1
    d = pd.DataFrame(rows, columns=["game", "role", "known"])
    p = d.pivot_table(index="role", columns="game", values="known")
    return dict(
        roles=ROLES,
        known=[[round(100 * float(v)) for v in p.loc[r]] for r in range(5)],
        n=d.groupby("game").size().floordiv(5).tolist(),
    )


def drained(ss, n, profile):
    """Share of each role's usual pool already burned when a game starts, best-of-fives."""
    book, rows = Book(n, *profile), []
    for si, s in enumerate(ss):
        if si >= B.WARMUP and s["format"] == "best-of-5":
            sn, used, everything = F.Snapshot(book, s), np.zeros(n, bool), np.ones(n, bool)
            for g in s["games"]:
                for t in g["lineup"]:
                    for r in range(5):
                        rows.append((g["no"], r, sn.pool(g["lineup"][t][r][0], r, everything)[used].sum()))
                for t in g["lineup"]:
                    for r in range(5):
                        used[g["lineup"][t][r][2]] = True
        book.write(s)
    d = pd.DataFrame(rows, columns=["game", "role", "gone"]).pivot_table(index="role", columns="game", values="gone")
    return [[round(100 * float(v)) for v in d.loc[r]] for r in range(5)]


def calibrate(ss, n, w, profile):
    """Chance a team takes a champion if the other side leaves it open all draft; curve learned on 2025, checked on 2026."""
    book, rows = Book(n, *profile), []
    for si, s in enumerate(ss):
        if si >= B.WARMUP:
            sn = F.Snapshot(book, s)
            used, reb = np.zeros(n, bool), np.zeros(n, bool)
            for g in s["games"]:
                teams = [g["blue"], g["red"]]
                pids = {t: [g["lineup"][t][r][0] for r in range(5)] for t in teams}
                took = {t: {c for k, x, c in g["actions"] if k == "pick" and x == t} for t in teams}
                bans = {t: {c for k, x, c in g["actions"] if k == "ban" and x == t} for t in teams}
                for t in teams:
                    o = teams[1 - teams.index(t)]
                    W = B.team_wish(sn, w, t, pids[t], ~used, reb, 0, [], [], pids[o], g["no"], g["first_pick"] == t)
                    for c in np.where(W > 0.02)[0]:
                        if c not in bans[o] and c not in took[o]:
                            rows.append((s["date"].year, W[c], c in took[t]))
                for t in teams:
                    for r in range(5):
                        used[g["lineup"][t][r][2]] = True
                    for c in bans[t]:
                        reb[c] = True
        book.write(s)
    d = pd.DataFrame(rows, columns=["yr", "p", "y"])
    lo = lambda p: np.log(np.clip(p, 1e-3, 1 - 1e-3) / (1 - np.clip(p, 1e-3, 1 - 1e-3)))
    tr, te = d[d.yr == 2025], d[d.yr == 2026].copy()
    X = np.c_[np.ones(len(tr)), lo(tr.p), lo(tr.p) ** 2]
    y = tr.y.to_numpy(float)
    b = minimize(lambda b: np.logaddexp(0, -(2 * y - 1) * (X @ b)).mean(), [0, 1, 0]).x
    # never let the curve turn down again: hold it flat past its peak
    peak = -b[1] / (2 * b[2]) if b[2] < 0 else 9.0
    q = lambda p: 1 / (1 + np.exp(-(b[0] + b[1] * np.minimum(lo(p), peak) + b[2] * np.minimum(lo(p), peak) ** 2)))
    te["q"] = q(te.p)
    bins = te.groupby(pd.cut(te.q, [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 1]), observed=True).agg(
        said=("q", "mean"), happened=("y", "mean"), n=("y", "size")
    )
    return [round(float(v), 5) for v in b] + [round(float(peak), 4)], [
        [round(100 * a, 1), round(100 * c, 1), int(k)] for a, c, k in bins.itertuples(index=False)
    ]


def survival(ss, n, w, profile):
    """Chance that a champion is gone by the end of game k, seen from before the series. Curve from 2025, checked on 2026."""
    book, rows = Book(n, *profile), []
    for si, s in enumerate(ss):
        if si >= B.WARMUP and len(s["games"]) >= 2:
            sn, g0 = F.Snapshot(book, s), s["games"][0]
            seats = [(g0["lineup"][t][r][0], r) for r in range(5) for t in (g0["blue"], g0["red"])]
            ahead = F.look_ahead(sn, seats, np.zeros(n, bool), 1, len(s["games"]) + 1, w)
            used = np.zeros(n, bool)
            for k, g in enumerate(s["games"], 1):
                for t in g["lineup"]:
                    for r in range(5):
                        used[g["lineup"][t][r][2]] = True
                gone = 1 - ahead[k][0]
                rows += [(s["date"].year, k, gone[c], used[c]) for c in np.where(gone > 0.03)[0]]
        book.write(s)
    d = pd.DataFrame(rows, columns=["yr", "game", "p", "y"])
    lo = lambda p: np.log(np.clip(p, 0.004, 0.996) / (1 - np.clip(p, 0.004, 0.996)))
    tr, te = d[d.yr == 2025], d[d.yr == 2026].copy()
    y, x = tr.y.to_numpy(float), lo(tr.p.to_numpy())
    b = minimize(lambda b: np.logaddexp(0, -(2 * y - 1) * (b[0] + b[1] * x)).mean(), [0, 1]).x
    te["q"] = 1 / (1 + np.exp(-(b[0] + b[1] * lo(te.p))))
    bins = te.groupby(pd.cut(te.q, [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1]), observed=True).agg(
        said=("q", "mean"), happened=("y", "mean"), n=("y", "size")
    )
    skill = 1 - float(((te.q - te.y) ** 2).mean()) / float(
        ((te.groupby("game").y.transform("mean") - te.y) ** 2).mean()
    )
    return [round(float(v), 5) for v in b], dict(
        bins=[[round(100 * a, 1), round(100 * c, 1), int(k)] for a, c, k in bins.itertuples(index=False)],
        skill=round(skill, 3),
    )


def if_left_open(p, curve):
    """Raw wish to how often it really happened; same arithmetic as ifLeftOpen() in the app."""
    a, b, c, peak = curve
    p = np.clip(p, 1e-3, 1 - 1e-3)
    x = np.minimum(np.log(p / (1 - p)), peak)
    return 1 / (1 + np.exp(-(a + b * x + c * x * x)))


def rest_of_series(ss, n, w, profile, curve):
    """ "Leave it and they play it before the series ends", asked at one pick turn per game and compared with what happened in 2026.

    Nothing is fitted here: it combines the chance they take it in this draft with the look-ahead for the games after it.
    """
    book, rows, asked = Book(n, *profile), [], 0
    for si, s in enumerate(ss):
        best_of = int(s["format"].split("-")[-1])
        if si >= B.WARMUP and best_of > 1 and s["date"].year == 2026:
            sn, used, reb, won = F.Snapshot(book, s), np.zeros(n, bool), np.zeros(n, bool), Counter()
            for i, g in enumerate(s["games"]):
                teams = [g["blue"], g["red"]]
                pids = {t: [g["lineup"][t][r][0] for r in range(5)] for t in teams}
                turn, asked = asked % 10, asked + 1
                picked, banned, picks, slot = np.zeros(n, bool), np.zeros(n, bool), {t: [] for t in teams}, 0
                for step, (kind, t, c) in enumerate(g["actions"]):
                    if kind == "pick" and slot == turn:
                        o = teams[1 - teams.index(t)]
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
                            g["first_pick"] == o,
                        )
                        rest = g["actions"][step:]
                        took = {x for k, who, x in rest if k == "pick" and who == t}
                        theirs = {x for k, who, x in rest if k == "pick" and who == o} | {
                            x for h in s["games"][i + 1 :] for k, who, x in h["actions"] if k == "pick" and who == o
                        }
                        ruled_out = took | {x for k, who, x in rest if k == "ban"}
                        q = now + (1 - now) * later
                        rows += [
                            (q[x], x in theirs)
                            for x in np.where(~(used | picked | banned) & (q > 0.01))[0]
                            if x not in ruled_out
                        ]
                    if kind == "pick":
                        picked[c] = True
                        picks[t].append(c)
                        slot += 1
                    else:
                        banned[c] = True
                won[g["winner"]] += 1
                used |= picked
                reb |= banned
        book.write(s)
    d = pd.DataFrame(rows, columns=["q", "y"])
    bins = d.groupby(pd.cut(d.q, [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 1]), observed=True).agg(
        said=("q", "mean"), happened=("y", "mean"), n=("y", "size")
    )
    return [[round(100 * a, 1), round(100 * c, 1), int(k)] for a, c, k in bins.itertuples(index=False)]


def rival_want(
    sn, book, w, curve, teams, pids, picks, used, picked, banned, reb, slot, game_no, best_of, won, t, o, first
):
    """What team `t` risks by leaving champions to team `o`: (chance now, chance in a later game if it survives this one).

    `first`: does `o` have first pick?
    """
    post = {x: F.role_posterior(sn, picks[x], pids[x]) for x in teams}
    empty = [float(np.clip(1 - (post[x].sum(0)[r] if len(post[x]) else 0), 0, 1)) for r in range(5) for x in teams]
    seats = [(pids[x][r], r) for r in range(5) for x in teams]
    ahead = F.look_ahead(sn, seats, used, game_no, best_of, w, dict(picked=picked, banned=banned, empty=empty))
    played = F.chance_played((book.elo[o] - book.elo[t]) / 100, best_of, (won[o], won[t]), best_of, w["score"])
    later = F.later_want(ahead, played, [i for i in range(10) if teams[i % 2] == o])
    avail = ~(used | picked | banned)
    now = B.team_wish(sn, w, o, pids[o], avail, reb, slot, picks[o], picks[t], pids[t], game_no, first)
    return if_left_open(now, curve), later


def series_length(ss, w):
    """How often each later game is really played, against what the ratings and series score say beforehand (weights from 2025)."""
    elo, rows = defaultdict(lambda: 1500.0), []
    for si, s in enumerate(ss):
        best_of, a, b = int(s["format"].split("-")[-1]), s["games"][0]["blue"], s["games"][0]["red"]
        wins = Counter(g["winner"] for g in s["games"])
        if (
            si >= B.WARMUP and best_of > 1 and max(wins.values()) == best_of // 2 + 1
        ):  # skip the few series with a missing game
            rows.append(
                (
                    s["date"].year,
                    best_of,
                    len(s["games"]),
                    *(F.chance_played((elo[a] - elo[b]) / 100, best_of, (0, 0), best_of, w["score"]) + [0, 0])[:5],
                )
            )
        for g in s["games"]:
            gap = elo[g["blue"]] - elo[g["red"]]
            d = 28 * ((g["winner"] == g["blue"]) - 1 / (1 + 10 ** (-(gap + 25) / 400)))
            elo[g["blue"]] += d
            elo[g["red"]] -= d
    d = pd.DataFrame(rows, columns=["yr", "bo", "n", *range(1, 6)])
    out = {}
    for best_of in (3, 5):
        q = d[d.bo == best_of]
        out[f"best_of_{best_of}"] = dict(
            n=len(q),
            said=[round(100 * float(q[k].mean()), 1) for k in range(1, best_of + 1)],
            happened=[round(100 * float((q.n >= k).mean()), 1) for k in range(1, best_of + 1)],
        )
    return out


def main():
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n, profile = len(champs), background(players, champs)
    bt = pickle.loads((OUT / "backtest.pkl").read_bytes())
    w = bt["w"]
    log = compact(ss, champs, profile)
    named = lambda names, v: dict(zip(names, map(float, v)))
    write_json(WEB / "public" / "data" / "drafts.json", log, separators=(",", ":"))
    curve, reliability = calibrate(ss, n, w, profile)
    gone_curve, gone_check = survival(ss, n, w, profile)
    model = dict(
        mix=F.MIX,
        late_from=F.LATE,
        stars=F.STARS,
        what_live=[[named(F.WHAT_LIVE, v) for v in by_phase] for by_phase in w["live"]],
        what_pre=[named(F.WHAT_PRE, v) for v in w["pre"]],
        who=dict(zip(F.WHO, map(float, w["who"]))),
        ban1=dict(zip(F.BAN, map(float, w["ban1"]))),
        ban2=dict(zip(F.BAN, map(float, w["ban2"]))),
        open_curve=curve,
        gone_curve=gone_curve,
        score=w["score"],
    )
    write_json(WEB / "src" / "data" / "model.json", model, indent=1)
    result = dict(
        stale=stale_vs_live(ss, n, w, profile),
        burn=burn(ss) | dict(drained=drained(ss, n, profile)),
        reliability=reliability,
        gone=gone_check,
        leave_it=rest_of_series(ss, n, w, profile, curve),
        length=series_length(ss, w),
        scores=bt.get("scores", {}),
        trees=read_json(OUT / "ceiling.json")["ranker"],
        totals=dict(
            series=len(ss),
            games=sum(len(s["games"]) for s in ss),
            decisions=sum(len(g["actions"]) for s in ss for g in s["games"]),
        ),
    )
    write_json(WEB / "src" / "data" / "backtest.json", result, indent=1)
    print(json.dumps(result, indent=None)[:3000])
    print("drafts.json", round((WEB / "public" / "data" / "drafts.json").stat().st_size / 1e3), "KB")


if __name__ == "__main__":
    main()
