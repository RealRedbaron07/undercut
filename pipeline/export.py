"""Freeze everything the browser needs.

web/public/data/drafts.json   compact draft history (git-ignored; built from the GRID clone, shipped only with the hosted demo)
web/public/data/elsewhere.bin champions played in other leagues (git-ignored too; made from the Oracle's Elixir files)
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
from outside import STEP
from scipy.optimize import minimize
from state import (
    HALF_LIFE,
    KEY,
    KIND,
    OUT,
    POPULAR,
    ROLES,
    SMALL,
    SPACING,
    WEB,
    background,
    expected_score,
    load,
    read_json,
    series_list,
    write_json,
)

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


KINDS = ["top", "west", "major", "low"]
MATCH = np.dtype(  # one match from elsewhere in 35 bytes: 19,000 of them have to load quickly
    [
        ("day", "<u2"),  # since 2025 began, in fiftieths
        ("kind", "u1"),
        ("home", "u1"),  # one of our leagues, or 255
        ("over", "i1"),  # blue's result against expectation, in 127ths
        ("seats", "u1", 10),  # blue, then red; 255 where unknown
        ("fresh", "u1", 5),  # how fresh each of the ten picks was, in 15ths, two to a byte
        ("bans", "u1", 10),  # the six early ones, then the four late ones
        ("order", "u1", 5),  # the picks in draft order, as seat numbers, two to a byte; 255 where nobody recorded it
    ]
)


def in_pairs(values):
    """Ten numbers below 16 in five bytes."""
    v = np.asarray(values, int)
    return v[::2] * 16 + v[1::2]


def pack(outside):
    """Matches from elsewhere as one block of bytes. The numbers were rounded to fit in pipeline/outside.py."""
    table = np.zeros(len(outside), MATCH)
    for row, g in zip(table, outside):
        seat = {c: k for k, c in enumerate(g.seats)}
        row["day"], row["over"] = round(g.day * STEP["day"]), round(g.over * STEP["over"])
        row["kind"] = KINDS.index(g.kind)
        row["home"] = LEAGUES.index(g.home) if g.home in LEAGUES else 255
        row["seats"] = [c if c >= 0 else 255 for c in g.seats]
        row["fresh"] = in_pairs([round(f * STEP["fresh"]) for f in g.fresh])
        row["bans"] = [b if b >= 0 else 255 for b in (*g.early_bans, *g.late_bans)]
        row["order"] = in_pairs([seat[c] for c in g.picks]) if g.picks else 255
    return table.tobytes()


def compact(ss, champs, profile):
    """The whole draft history, small enough to load in a browser."""
    macro = pd.read_parquet(OUT / "macro.parquet").set_index([*KEY, "team_id"])
    teams, players, events, series = {}, {}, [], []
    whole = lambda v: None if pd.isna(v) else round(float(v))
    for s in ss:
        ev = (s["event"], s["stage"])
        if ev not in events:
            events.append(ev)
        games = []
        for g in s["games"]:
            teams[g["blue"]], teams[g["red"]] = g["blue_name"], g["red_name"]
            sides = (g["blue"], g["red"])
            row = [
                g["game_id"],
                g["no"],
                g["patch"],
                *sides,
                int(g["first_pick"] == g["blue"]),
                int(g["winner"] == g["blue"]),
                int(g["seconds"] or 0),
            ]
            for t in sides:
                players |= {pid: name for pid, name, _ in g["lineup"][t].values()}
                row.append([x for r in range(5) for x in (g["lineup"][t][r][0], g["lineup"][t][r][2])])
            row.append([c * 4 + (2 if k == "pick" else 0) + int(t == g["blue"]) for k, t, c in g["actions"]])
            for t in sides:
                k = (s["series_id"], s["session"], g["game_id"], t)
                if k not in macro.index:
                    row.append(None)
                    continue
                x = macro.loc[k]
                row.append(
                    [
                        *[whole(100 * x[k]) for k in ("top", "mid", "bot", "invade")],
                        dict(top=0, mid=1, bot=2).get(x.start),
                        *[whole(x.get(f"first_{o}")) for o in ("dragon", "grubs", "herald", "tower")],
                        *[whole(x.get(f"gank_{r}")) or 0 for r in ROLES],
                        *[whole(x.get(f"gd15_{r}")) for r in ROLES],
                    ]
                )
            row.append(int(g["drafted"]))
            games.append(row)
        league = LEAGUES.index(s["league"]) if s["league"] in LEAGUES else 0
        date = s["date"].strftime("%Y-%m-%dT%H:%MZ")
        series.append([s["series_id"], date, league, events.index(ev), s["best_of"], games])
    return dict(
        champs=[
            [c, key_of(c), float(p), round(float(w), 9), "/".join(classes(c))]
            for c, p, w in zip(champs, profile.phys, profile.weight)
        ],
        teams={k: [v, shorten(v)] for k, v in teams.items()},
        players=players,
        events=events,
        leagues=LEAGUES,
        series=series,
    )


# ------------------------------------------------------------------------------------------- how far to trust each number
def log_odds(p, least=1e-3):
    p = np.clip(p, least, 1 - least)
    return np.log(p / (1 - p))


def reliability(d, edges):
    """Said and happened, per bin: [[mean forecast, how often it came true, cases], ...]."""
    bins = d.groupby(pd.cut(d.q, edges), observed=True).agg(said=("q", "mean"), happened=("y", "mean"), n=("y", "size"))
    return [[round(100 * a, 1), round(100 * c, 1), int(k)] for a, c, k in bins.itertuples(index=False)]


def printed_or_live(ss, n, w, profile):
    """Top-5 hit rate per game number: the list you printed before the series, against Undercut at the moment of the pick."""
    hist, rows = defaultdict(list), []
    lineups = lambda s: [(g, t, r, *g["lineup"][t][r]) for g in s["games"] for t in g["lineup"] for r in range(5)]
    for s, sn, _ in B.snapshots(ss, n, profile, warmup=0):
        printed = {}
        for pid in {pid for *_, pid, _, _ in lineups(s)}:
            count = Counter()
            for day, c in hist[pid]:
                count[c] += 0.5 ** ((s["day"] - day) // 1 / 45)
            printed[pid] = {c for c, _ in count.most_common(5)}
        for d in F.decisions(s, n):
            if d.kind == "ban" or d.role is None or s["best_of"] == 1 or not d.game["drafted"]:
                continue
            pid = d.at.our_players[d.role]
            if len(hist[pid]) >= 20:
                hit = None
                if s["date"].year == 2026:
                    p, _ = F.forecast_role(sn, w, d.at, d.role)
                    hit = bool(p[d.champ] > 0 and (p > p[d.champ]).sum() < 5)
                rows.append((s["date"].year == 2026, d.at.game, d.champ in printed[pid], hit))
        for *_, pid, _, c in lineups(s):
            hist[pid].append((s["day"], c))
    d = pd.DataFrame(rows, columns=["test", "game", "printed", "live"])
    every, test = d.groupby("game").printed.agg(["mean", "size"]), d[d.test].groupby("game")
    percent = lambda v: [round(100 * float(x), 1) for x in v]
    return dict(
        all_seasons=dict(printed=percent(every["mean"]), n=every["size"].tolist()),
        season_2026=dict(printed=percent(test.printed.mean()), live=percent(test.live.mean()), n=test.size().tolist()),
    )


def burn(ss):
    """Share of picks that are a familiar champion (3+ earlier stage games), by role and game number, best-of-fives only."""
    seen, total, rows = Counter(), Counter(), []
    for s in ss:
        line = [(g["no"], r, *g["lineup"][t][r]) for g in s["games"] for t in g["lineup"] for r in range(5)]
        if s["best_of"] == 5:
            rows += [(no, r, seen[pid, c] >= 3) for no, r, pid, _, c in line if total[pid] >= 20]
        seen.update((pid, c) for *_, pid, _, c in line)
        total.update(pid for *_, pid, _, _ in line)
    d = pd.DataFrame(rows, columns=["game", "role", "known"])
    p = d.pivot_table(index="role", columns="game", values="known")
    return dict(
        roles=ROLES,
        known=[[round(100 * float(v)) for v in p.loc[r]] for r in range(5)],
        n=d.groupby("game").size().floordiv(5).tolist(),
    )


def drained(ss, n, profile):
    """Share of each role's usual pool already burned when a game starts, best-of-fives."""
    rows, everything = [], np.ones(n, bool)
    for s, sn, _ in B.snapshots(ss, n, profile):
        for m, g in F.kick_offs(s, n) if s["best_of"] == 5 else ():
            for players in (m.our_players, m.their_players):
                rows += [(g["no"], r, sn.pool(pid, r, everything)[~m.open].sum()) for r, pid in enumerate(players)]
    d = pd.DataFrame(rows, columns=["game", "role", "gone"]).pivot_table(index="role", columns="game", values="gone")
    return [[round(100 * float(v)) for v in d.loc[r]] for r in range(5)]


def calibrate(ss, n, w, profile):
    """Chance a team takes a champion if the other side leaves it open all draft; curve learned on 2025, checked on 2026."""
    rows = []
    for s, sn, _ in B.snapshots(ss, n, profile):
        for start, g in F.kick_offs(s, n):
            made = lambda kind, t: {c for k, x, c in g["actions"] if k == kind and x == t}
            for m in (start, start.flip()):
                wish = F.team_wish(sn, w, m)
                blocked, took = made("ban", m.them) | made("pick", m.them), made("pick", m.us)
                rows += [(s["date"].year, wish[c], c in took) for c in np.where(wish > 0.02)[0] if c not in blocked]
    d = pd.DataFrame(rows, columns=["yr", "p", "y"])
    tr, te = d[d.yr == 2025], d[d.yr == 2026].copy()
    x, y = log_odds(tr.p.to_numpy()), tr.y.to_numpy(float)
    X = np.c_[np.ones(len(x)), x, x**2]
    b = minimize(lambda b: np.logaddexp(0, -(2 * y - 1) * (X @ b)).mean(), [0, 1, 0]).x
    # Never let the curve turn down again: hold it flat past its peak.
    peak = -b[1] / (2 * b[2]) if b[2] < 0 else 9.0
    curve = [round(float(v), 5) for v in b] + [round(float(peak), 4)]
    te["q"] = if_left_open(te.p.to_numpy(), curve)
    return curve, reliability(te, [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 1])


def survival(ss, n, w, profile):
    """Chance that a champion is gone by the end of game k, seen from before the series. Curve from 2025, checked on 2026."""
    rows = []
    for s, sn, _ in B.snapshots(ss, n, profile):
        if len(s["games"]) < 2:
            continue
        ahead = F.look_ahead(sn, seats_of(s["games"][0]), np.zeros(n, bool), 1, len(s["games"]) + 1, w)
        used = np.zeros(n, bool)
        for k, g in enumerate(s["games"], 1):
            used[[c for line in g["lineup"].values() for _, _, c in line.values()]] = True
            gone = 1 - ahead[k][0]
            rows += [(s["date"].year, k, gone[c], used[c]) for c in np.where(gone > 0.03)[0]]
    d = pd.DataFrame(rows, columns=["yr", "game", "p", "y"])
    tr, te = d[d.yr == 2025], d[d.yr == 2026].copy()
    y, x = tr.y.to_numpy(float), log_odds(tr.p.to_numpy(), 0.004)
    b = minimize(lambda b: np.logaddexp(0, -(2 * y - 1) * (b[0] + b[1] * x)).mean(), [0, 1]).x
    te["q"] = 1 / (1 + np.exp(-(b[0] + b[1] * log_odds(te.p, 0.004))))
    usual = te.groupby("game").y.transform("mean")
    skill = 1 - float(((te.q - te.y) ** 2).mean()) / float(((usual - te.y) ** 2).mean())
    bins = reliability(te, [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1])
    return [round(float(v), 5) for v in b], dict(bins=bins, skill=round(skill, 3))


def seats_of(g):
    """The ten (player, role) pairs of a game, blue and red in turn."""
    return [(g["lineup"][t][r][0], r) for r in range(5) for t in (g["blue"], g["red"])]


def if_left_open(p, curve):
    """Raw wish to how often it really happened; same arithmetic as ifLeftOpen() in the app."""
    a, b, c, peak = curve
    x = np.minimum(log_odds(p), peak)
    return 1 / (1 + np.exp(-(a + b * x + c * x * x)))


def rest_of_series(ss, n, w, profile, curve):
    """ "Leave it and they play it before the series ends", asked at one pick turn per game and compared with what happened in 2026.

    Nothing is fitted here: it combines the chance they take it in this draft with the look-ahead for the games after it.
    """
    rows, asked = [], 0
    for s, sn, book in B.snapshots(ss, n, profile, (2026,)):
        if s["best_of"] == 1:
            continue
        drafts = defaultdict(list)
        for d in F.decisions(s, n):
            drafts[d.game["no"]].append(d)
        won = Counter()
        for i, g in enumerate(s["games"]):
            turn, asked = asked % 10, asked + 1
            for d in drafts[g["no"]]:
                if d.kind == "ban" or d.at.slot != turn or not g["drafted"]:
                    continue
                now, later = rival_want(sn, book, w, curve, d, s["best_of"], won)
                rest = drafts[g["no"]][d.step :]
                after = [x for h in s["games"][i + 1 :] for x in drafts[h["no"]]]
                theirs = {x.champ for x in rest + after if x.kind == "pick" and x.at.us == d.at.them}
                ruled_out = {x.champ for x in rest if x.kind == "ban" or x.at.us == d.at.us}
                q = now + (1 - now) * later
                rows += [(q[c], c in theirs) for c in np.where(d.at.open & (q > 0.01))[0] if c not in ruled_out]
            won[g["winner"]] += 1
    return reliability(pd.DataFrame(rows, columns=["q", "y"]), [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 1])


def rival_want(sn, book, w, curve, d, best_of, won):
    """What the team to act risks by leaving champions to the other: (chance now, chance in a later game if it survives this one)."""
    m, sides = d.at, (d.game["blue"], d.game["red"])
    done = d.game["actions"][: d.step]
    made = lambda kind: np.isin(np.arange(sn.n), [c for k, _, c in done if k == kind])
    picked, banned = made("pick"), made("ban")
    empty = {t: F.empty_roles(sn.roles(x.ours, x.our_players)) for t, x in ((m.us, m), (m.them, m.flip()))}
    ahead = F.look_ahead(
        sn,
        seats_of(d.game),
        ~(m.open | picked | banned),
        m.game,
        best_of,
        w,
        dict(picked=picked, banned=banned, empty=[empty[t][r] for r in range(5) for t in sides]),
    )
    gap = (book.elo[m.them] - book.elo[m.us]) / 100
    played = F.chance_played(gap, best_of, (won[m.them], won[m.us]), best_of, w["score"])
    later = F.later_want(ahead, played, [i for i in range(10) if sides[i % 2] == m.them])
    return if_left_open(F.team_wish(sn, w, m.flip()), curve), later


def series_length(ss, w):
    """How often each later game is really played, against what the ratings and series score say beforehand (weights from 2025)."""
    elo, rows = defaultdict(lambda: 1500.0), []
    for si, s in enumerate(ss):
        best_of, a, b = s["best_of"], s["games"][0]["blue"], s["games"][0]["red"]
        wins = Counter(g["winner"] for g in s["games"])
        # Skip the few series with a missing game.
        if si >= B.WARMUP and best_of > 1 and max(wins.values()) == best_of // 2 + 1:
            said = F.chance_played((elo[a] - elo[b]) / 100, best_of, (0, 0), best_of, w["score"])
            rows.append((best_of, len(s["games"]), *(said + [0, 0])[:5]))
        for g in s["games"]:
            over = 28 * (float(g["winner"] == g["blue"]) - expected_score(elo[g["blue"]] - elo[g["red"]]))
            elo[g["blue"]] += over
            elo[g["red"]] -= over
    d = pd.DataFrame(rows, columns=["bo", "n", *range(1, 6)])
    return {
        f"best_of_{best_of}": dict(
            n=len(q),
            said=[round(100 * float(q[k].mean()), 1) for k in range(1, best_of + 1)],
            happened=[round(100 * float((q.n >= k).mean()), 1) for k in range(1, best_of + 1)],
        )
        for best_of, q in ((k, d[d.bo == k]) for k in (3, 5))
    }


def main():
    games, drafts, players, champs = load()
    ss = series_list(games, drafts, players, champs)
    n, profile = len(champs), background(players, champs)
    bt = pickle.loads((OUT / "backtest.pkl").read_bytes())
    w = bt["w"]
    data = WEB / "public" / "data"
    write_json(data / "drafts.json", compact(ss, champs, profile), separators=(",", ":"))
    (data / "elsewhere.bin").write_bytes(pack(profile.outside))
    named = lambda names, v: dict(zip(names, map(float, v)))
    curve, open_check = calibrate(ss, n, w, profile)
    gone_curve, gone_check = survival(ss, n, w, profile)
    model = dict(
        half_life=HALF_LIFE,
        kinds=dict(ours=[KIND[k] for k in LEAGUES], elsewhere=KINDS, popular=POPULAR, small=SMALL),
        step=STEP,
        spacing=SPACING,
        mix=F.MIX,
        few=F.FEW,
        late_from=F.LATE,
        stars=F.STARS,
        context=F.CONTEXT,
        what_live=[[named(F.WHAT_LIVE, v) for v in by_phase] for by_phase in w["live"]],
        what_pre=[named(F.WHAT_PRE, v) for v in w["pre"]],
        who=named(F.WHO, w["who"]),
        ban1=named(F.BAN, w["ban1"]),
        ban2=named(F.BAN, w["ban2"]),
        open_curve=curve,
        gone_curve=gone_curve,
        score=w["score"],
    )
    write_json(WEB / "src" / "data" / "model.json", model, indent=1)
    result = dict(
        stale=printed_or_live(ss, n, w, profile),
        burn=burn(ss) | dict(drained=drained(ss, n, profile)),
        reliability=open_check,
        gone=gone_check,
        leave_it=rest_of_series(ss, n, w, profile, curve),
        length=series_length(ss, w),
        scores=bt.get("scores", {}),
        reasons=read_json(OUT / "reasons.json"),
        trees=read_json(OUT / "ceiling.json")["ranker"],
        totals=dict(
            series=len(ss),
            games=sum(len(s["games"]) for s in ss),
            decisions=sum(len(g["actions"]) for s in ss for g in s["games"]),
            undrafted=sum(not g["drafted"] for s in ss for g in s["games"]),
            elsewhere=len(profile.outside),
        ),
        traits=read_json(OUT / "traits.json"),
        second_opinion=read_json(OUT / "second_opinion.json") if profile.outside else None,
    )
    write_json(WEB / "src" / "data" / "backtest.json", result, indent=1)
    print(json.dumps({k: v for k, v in result.items() if k not in ("scores", "reasons")}))
    print({name: f"{(data / name).stat().st_size / 1e3:.0f} KB" for name in ("drafts.json", "elsewhere.bin")})


if __name__ == "__main__":
    main()
