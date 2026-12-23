"""Things people say about drafting, tested on every game in the data.

Each test controls for how good the teams (or players) are, because good teams make every habit look smart.
Results go to web/src/data/beliefs.json and are shown in the app next to the forecasts, including the ones that failed.
The questions about synergy, AP/AD balance and "X factor" counters came from Alp, before the numbers were known;
so did the prediction that jungle would run out of picks first.
"""

from __future__ import annotations

import pickle

import backtest as B
import forecast as F
import numpy as np
import pandas as pd
from scipy import optimize, sparse
from state import KEY, OUT, ROLES, WEB, Book, background, load, series_list, write_json

RNG = np.random.default_rng(2026)
Z90 = 1.645


# --------------------------------------------------------------------------------------------- small statistics
def logit(cols, df, l2=1e-3):
    X, y = df[cols].to_numpy(float).copy(), df.y.to_numpy(float)
    r = optimize.minimize(
        lambda b: np.logaddexp(0, -(2 * y - 1) * (X @ b)).sum() + l2 * b @ b, np.zeros(len(cols)), method="BFGS"
    )
    p = 1 / (1 + np.exp(-X @ r.x))
    se = np.sqrt(np.diag(np.linalg.inv((X * (p * (1 - p))[:, None]).T @ X)))
    return dict(zip(cols, r.x)), dict(zip(cols, se))


def points(b, se):
    """Log-odds to win-rate points in an even game: [estimate, low, high], 90% interval."""
    f = lambda v: round(float(100 * (1 / (1 + np.exp(-v)) - 0.5)), 1)
    return [f(b), f(b - Z90 * se), f(b + Z90 * se)]


def interval(b, se, k=1.0):
    return [round(k * b), round(k * (b - Z90 * se)), round(k * (b + Z90 * se))]


def log_loss(p, y):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return float(-(y * np.log(p) + (1 - y) * np.log(1 - p)).mean())


def lane_design(df):
    """Signed player and champion indicator columns: +1 for one laner, -1 for the other."""
    n, r, blocks = len(df), np.arange(len(df)), []
    for a, b in ((df.player_id, df.player_id_o), (df.champion + df.role, df.champion_o + df.role)):
        cat = pd.Categorical(pd.concat([a, b]))
        m = len(cat.categories)
        blocks.append(
            sparse.csr_matrix((np.ones(n), (r, cat.codes[:n])), (n, m))
            - sparse.csr_matrix((np.ones(n), (r, cat.codes[n:])), (n, m))
        )
    return blocks


def lane_effect(df, col, lam=8.0):
    """Gold lead at 15:00 from one extra column, after player and champion strength (ridge)."""
    X = sparse.hstack([*lane_design(df), sparse.csr_matrix(df[[col]].to_numpy(float))]).tocsc()
    k, y = X.shape[1] - 1, df.gd.to_numpy()
    inv = np.linalg.inv((X.T @ X + sparse.diags(np.r_[np.full(k, lam), 1e-6])).toarray())
    b = inv @ (X.T @ y)
    res = y - X @ b
    return float(b[k]), float(np.sqrt(inv[k, k] * (res @ res) / (len(y) - min(len(y) // 3, 200))))


def lane_residual(df, lam=8.0):
    X, y = sparse.hstack(lane_design(df)).tocsc(), df.gd.to_numpy()
    return y - X @ np.linalg.solve((X.T @ X + sparse.identity(X.shape[1]) * lam).toarray(), X.T @ y)


def beyond_luck(values, groups, strata, minimum, rounds=400):
    """Do group averages differ more than shuffled data would? Returns (p-value, SD of the real part, number of groups)."""
    df = pd.DataFrame(dict(v=values, g=groups, s=strata))
    size = df.groupby("g").v.transform("size")
    df = df[size >= minimum]
    var = df.groupby("s").v.transform("var")

    def q(v):
        m = pd.Series(v / np.sqrt(var.to_numpy())).groupby(df.g.to_numpy()).agg(["mean", "size"])
        return float((m["mean"] ** 2 * m["size"]).sum())

    seen = q(df.v.to_numpy())
    idx = df.reset_index(drop=True).groupby("s").indices
    null = []
    for _ in range(rounds):
        v = df.v.to_numpy().copy()
        for ix in idx.values():
            v[ix] = RNG.permutation(v[ix])
        null.append(q(v))
    null = np.array(null)
    tau2 = max(0.0, (seen - null.mean()) / float((1 / var).sum()))
    return float((null >= seen).mean()), float(np.sqrt(tau2)), int(df.g.nunique())


# ------------------------------------------------------------------------------------------------------- the data
def game_table(ss, profile, n):
    """One row per game with draft features that were knowable beforehand (blue minus red)."""
    book, rows = Book(n, *profile), []
    phys, weight = profile.phys, profile.weight
    for si, s in enumerate(ss):
        sn = F.Snapshot(book, s) if si >= 60 else None
        won, best_of = {}, int(s["format"].split("-")[-1])
        for g in s["games"]:
            f = {}
            for t in (g["blue"], g["red"]):
                c = np.array([g["lineup"][t][r][2] for r in range(5)])
                i, j = np.triu_indices(5, 1)
                f[t] = dict(
                    phys=float((weight[c] * phys[c]).sum() / weight[c].sum()),
                    synergy=float(sn.syn[c[i], c[j]].mean()) if sn else np.nan,
                    form=float(sn.form[c].sum()) if sn else np.nan,
                    contested=float(sn.presence[c].sum()) if sn else np.nan,
                )
            b, r = f[g["blue"]], f[g["red"]]
            ahead = won.get(g["blue"], 0) - won.get(g["red"], 0)
            won[g["winner"]] = won.get(g["winner"], 0) + 1
            rows.append(
                dict(
                    date=s["date"],
                    game_id=g["game_id"],
                    sid=s["series_id"],
                    no=g["no"],
                    y=float(g["winner"] == g["blue"]),
                    blue=1.0,
                    fp=1.0 if g["first_pick"] == g["blue"] else -1.0,
                    elo=(book.elo[g["blue"]] - book.elo[g["red"]]) / 100,
                    phys_b=b["phys"],
                    phys_r=r["phys"],
                    best_of=best_of,
                    ahead=ahead,
                    lead=ahead if best_of == 5 else 0,
                    **{k: b[k] - r[k] for k in ("synergy", "form", "contested")},
                )
            )
        book.write(s)
    return pd.DataFrame(rows)


def pick_edges(ss, profile, n):
    """What spoke for every real pick, summed per team and game, blue minus red.

    Three voices, in units of the forecast: the draft on the board (fit), the meta, and the player's own habits. Their
    weights come from what pros pick, never from who won, so holding them against results is a fair test. `fits` and
    `well` count picks that would have earned the first and the second fit star in the app.
    """
    w = pickle.loads((OUT / "backtest.pkl").read_bytes())["w"]
    D, at = B.collect(ss, n, profile)["live"], {k: i for i, k in enumerate(F.WHAT_LIVE)}
    rows = []
    for X, M, c, i in zip(D["X"], D["M"], D["y"], D["info"]):
        ww = F.pick_weights(w, "live", i["game"], i["slot"])
        p = F.softmax_masked(X @ ww, M)
        fit, rivals = F.fit_edge(X, ww, p, c), np.argsort(-p)[: F.STARS["rivals"]]
        edge = X[c] * ww - (X[rivals] * ww).mean(0)
        rows.append(
            dict(
                sid=i["sid"],
                no=i["game"],
                team=i["team"],
                fit=fit,
                meta=edge[at["hot"]] + edge[at["contested"]],
                habit=edge[at["pool"]] + edge[at["targeted"]],
                fits=float(F.STARS["fits"] < fit <= F.STARS["fits_well"]),
                well=float(fit > F.STARS["fits_well"]),
            )
        )
    t = pd.DataFrame(rows).groupby(["sid", "no", "team"]).sum().reset_index()
    sides = pd.DataFrame(
        [dict(sid=s["series_id"], no=g["no"], blue_id=g["blue"], red_id=g["red"]) for s in ss for g in s["games"]]
    )
    a = sides.merge(t.rename(columns={"team": "blue_id"}), on=["sid", "no", "blue_id"])
    a = a.merge(t.rename(columns={"team": "red_id"}), on=["sid", "no", "red_id"], suffixes=("", "_r"))
    names = ["fit", "meta", "habit", "fits", "well"]
    for k in names:
        a[k] -= a[k + "_r"]
    return a[["sid", "no", *names]]


def lane_table(games):
    pl = pd.read_parquet(OUT / "players_roles.parquet")
    pl = (
        pl[pl.role.notna() & pl.champion.notna() & (pl.champion != "")]
        .merge(games[KEY + ["date"]], on=KEY)
        .sort_values(["date", "series_id"])
    )
    seen, total, prev, career = {}, {}, [], []
    for _, s in pl.groupby("series_id", sort=False):
        prev += [seen.get((r.player_id, r.champion), 0) for r in s.itertuples()]
        career += [total.get(r.player_id, 0) for r in s.itertuples()]
        for r in s.itertuples():
            seen[r.player_id, r.champion] = seen.get((r.player_id, r.champion), 0) + 1
            total[r.player_id] = total.get(r.player_id, 0) + 1
    pl["prev"], pl["career"] = prev, career
    snaps = pd.read_parquet(OUT / "snaps.parquet")
    g15 = snaps[(snaps.t >= 870) & (snaps.t <= 905)].sort_values("t").drop_duplicates(KEY + ["player_id"], keep="last")
    order = pd.read_parquet(OUT / "drafts.parquet").query("action == 'pick'")[KEY + ["champion", "seq"]]
    L = (
        pl.drop(columns=["gold"])
        .merge(g15[KEY + ["player_id", "gold"]], on=KEY + ["player_id"])
        .merge(order, on=KEY + ["champion"], how="left")
    )
    keep = KEY + ["role", "team_id", "player_id", "champion", "gold", "prev", "career", "seq"]
    a = L[keep].merge(L[keep], on=KEY + ["role"], suffixes=("", "_o"))
    a = a[a.team_id < a.team_id_o].reset_index(drop=True)
    a["gd"] = a.gold - a.gold_o
    return pl, a


# ------------------------------------------------------------------------------------------------------ the tests
def main():
    games, drafts, players, champs = load()
    n = len(champs)
    ss = series_list(games, drafts, players, champs)
    m = game_table(ss, background(players, champs), n).iloc[150:].copy()
    sd = {k: float(m[k].std()) for k in ("synergy", "form", "contested")}
    for k in sd:
        m[k + "_z"] = m[k] / sd[k]
    pl, lanes = lane_table(games)
    out = []
    say = lambda **k: out.append(k)

    q = pick_edges(ss, background(players, champs), n).merge(m, on=["sid", "no"])
    b, se = logit(["blue", "elo", "lead", "fits", "well"], q)
    voices = ["fit", "meta", "habit"]
    spread = {k: float(q[k].std()) for k in voices}
    bv, sv = logit(["blue", "elo", "lead", *voices], q)
    say(
        id="fit",
        claim="Pick what fits the draft, not what is popular",
        verdict="holds",
        n=f"{len(q):,} games",
        effect=points(b["well"], se["well"]),
        fits=points(b["fits"], se["fits"]),
        per_unit=points(bv["fit"], sv["fit"]),
        voices={k: points(bv[k] * spread[k], sv[k] * spread[k]) for k in voices},
        unit="win-rate points per pick that fits very well",
        text="Of the three voices behind a pick, only the draft on the board is linked to winning. Popularity and the player's own habits are not. That is why two of the three stars in the app are for fit.",
    )

    b, se = logit(["blue", "elo", "synergy_z"], m)
    say(
        id="synergy",
        claim="Champions that go together beat champions that are just strong",
        verdict="holds",
        n=f"{len(m):,} games",
        effect=points(b["synergy_z"], se["synergy_z"]),
        unit="win-rate points for a clearly better-fitting draft",
        text="The best draft signal in the data. Pairs that pros keep drafting together win more than the teams' strength explains, so synergy moves Undercut's win odds.",
    )
    b, se = logit(["blue", "elo", "form_z"], m)
    say(
        id="form",
        claim="Champions that have been winning lately keep winning",
        verdict="small",
        n=f"{len(m):,} games",
        effect=points(b["form_z"], se["form_z"]),
        unit="win-rate points for a clearly hotter draft",
        text="Small and close to the noise line, but it points the right way, so it gets a small say in the odds.",
    )

    share = np.r_[m.phys_b, m.phys_r]
    lop = int(((share > 0.85) | (share < 0.25)).sum())
    normal = float(((share >= 0.35) & (share <= 0.75)).mean())
    last = last_pick_rule(ss, background(players, champs))
    say(
        id="balance",
        claim="Keep AP and AD damage balanced",
        verdict="rule",
        n=f"{len(share):,} drafts",
        share=[round(100 * normal), lop],
        last=last,
        unit="of drafts are 35-75% physical",
        text=f"Pros treat this as law, so there is nothing to win or lose from it: only {lop} of {len(share):,} drafts {'was' if lop == 1 else 'were'} truly one-sided. Undercut uses it to forecast the next pick and warns you if your draft leaves the normal range.",
    )

    b, se = logit(["blue", "elo", "contested_z"], m)
    say(
        id="contested",
        claim="Get more of the contested meta champions",
        verdict="nothing",
        n=f"{len(m):,} games",
        effect=points(b["contested_z"], se["contested_z"]),
        unit="win-rate points for a clearly more contested draft",
        text="Pick and ban rate tells you what teams want, not what wins.",
    )

    pl["known"] = (pl.prev >= 3).astype(float)
    t = pl.groupby(KEY + ["team_id"]).agg(known=("known", "sum"), career=("career", "min")).reset_index()
    g = games[KEY + ["blue_id", "red_id", "game_id"]].loc[:, lambda d: ~d.columns.duplicated()]
    q = g.merge(t.rename(columns={"team_id": "blue_id", "known": "kb", "career": "cb"}), on=KEY + ["blue_id"]).merge(
        t.rename(columns={"team_id": "red_id", "known": "kr", "career": "cr"}), on=KEY + ["red_id"]
    )
    q = q[(q.cb >= 15) & (q.cr >= 15)].merge(m[["game_id", "y", "elo", "blue"]], on="game_id")
    q["edge"] = q.kb - q.kr
    b, se = logit(["blue", "elo", "edge"], q)
    e = lanes[(lanes.career >= 15) & (lanes.career_o >= 15)].copy()
    e["edge"] = (e.prev >= 3).astype(float) - (e.prev_o >= 3).astype(float)
    ge = lane_effect(e, "edge")
    say(
        id="comfort",
        claim="Push players off their comfort picks and they lose",
        verdict="nothing",
        n=f"{len(q):,} games, {len(e):,} lanes",
        effect=points(b["edge"], se["edge"]),
        gold=interval(*ge),
        unit="win-rate points per extra comfort pick",
        text="Lane gold is dead even between champions a player has shown three or more times and ones they have barely shown, and any effect on winning is too small to separate from luck. Ban what is likely, not what is familiar.",
    )

    lanes["later"] = np.sign(lanes.seq - lanes.seq_o)
    cp = {r: interval(*lane_effect(lanes[(lanes.role == r) & lanes.later.notna()], "later"), k=2) for r in ROLES}
    say(
        id="counterpick",
        claim="Save the counterpick for top",
        verdict="nothing",
        n=f"{len(lanes) // 5:,} games per role",
        by_role=cp,
        unit="gold at 15:00 for picking second in the lane",
        text="Picking after your lane opponent is worth no measurable gold in any role. Pros only blind-pick what is safe to blind.",
    )

    lanes["res"] = lane_residual(lanes)
    swap = lanes.champion > lanes.champion_o
    pair = np.where(swap, lanes.champion_o + " v " + lanes.champion, lanes.champion + " v " + lanes.champion_o)
    p, tau, k = beyond_luck(np.where(swap, -lanes.res, lanes.res), lanes.role + pair, lanes.role, 5)
    say(
        id="xfactor",
        claim="Some counters are an X factor",
        verdict="nothing",
        n=f"{k} lane matchups with 5+ games",
        p=round(p, 2),
        sd_gold=round(tau),
        unit="gold at 15:00",
        text="After accounting for the players and champions, lane matchups differ by no more than luck would produce. One may still decide a game; the data cannot tell you which one beforehand.",
    )

    long = pd.concat(
        [
            lanes.assign(t=lanes.team_id, c=lanes.champion, v=lanes.res),
            lanes.assign(t=lanes.team_id_o, c=lanes.champion_o, v=-lanes.res),
        ]
    )
    duo = {}
    for r1, r2 in (("bot", "support"), ("jungle", "mid"), ("top", "jungle")):
        x = long[long.role == r1][KEY + ["t", "c", "v"]].merge(
            long[long.role == r2][KEY + ["t", "c", "v"]], on=KEY + ["t"], suffixes=("1", "2")
        )
        pv, sdg, cnt = beyond_luck(
            (x.v1 + x.v2).to_numpy(), (x.c1 + " + " + x.c2).to_numpy(), np.full(len(x), "all"), 6
        )
        duo[f"{r1}+{r2}"] = [round(pv, 2), round(sdg), cnt]
    say(
        id="duos",
        claim="Bot and support is the duo to draft as a pair",
        verdict="lean",
        n="pairs with 6+ games",
        duos=duo,
        unit="gold at 15:00 between a good and an average pair",
        text="The only lane pair with a sign of a real effect. Jungle-mid and top-jungle pairs show none.",
    )

    five, three = m[m.best_of == 5], m[m.best_of == 3]
    b5, s5 = logit(["blue", "elo", "ahead"], five)
    b3, s3 = logit(["blue", "elo", "ahead"], three)
    say(
        id="lead",
        claim="Save something for Game 5",
        verdict="rarely",
        n=f"{len(five):,} games in best-of-fives",
        effect=points(b5["ahead"], s5["ahead"]),
        three=points(b3["ahead"], s3["ahead"]),
        unit="win-rate points per game of lead",
        text=f"Most best-of-fives end first: the team in front wins the next game about {points(b5['ahead'], s5['ahead'])[0]:.0f} points more often than the ratings explain. Best-of-threes show no such pull. Undercut counts a later game only by the chance it is played.",
    )

    z = m[m.date >= "2026"]
    b, se = logit(["blue", "elo", "fp"], z)
    say(
        id="firstpick",
        claim="First pick is worth giving up blue side",
        verdict="unclear",
        n=f"{len(z):,} games in 2026",
        effect=points(b["fp"], se["fp"]),
        side=points(b["blue"], se["blue"]),
        unit="win-rate points",
        text="Since 2026 teams choose one or the other. First pick alone shows no advantage and blue side leans ahead, but there are too few games to call it.",
    )

    # the win model that ships: strength, side, series score, synergy, form. Learned on 2025, checked on 2026.
    tr, te = m[m.date < "2026"], m[m.date >= "2026"]
    hold = {}
    for name, cols in {
        "team strength and side": ["blue", "elo"],
        "+ series score": ["blue", "elo", "lead"],
        "+ contested meta picks": ["blue", "elo", "lead", "contested_z"],
        "+ recent form": ["blue", "elo", "lead", "form_z"],
        "+ synergy": ["blue", "elo", "lead", "synergy_z"],
        "+ synergy and form": ["blue", "elo", "lead", "synergy_z", "form_z"],
    }.items():
        w, _ = logit(cols, tr)
        hold[name] = round(
            log_loss(1 / (1 + np.exp(-te[cols].to_numpy(float) @ np.array([w[c] for c in cols]))), te.y.to_numpy()), 4
        )
    # Five coefficients on 1,581 games: refitting on everything is safe once the held-out check above has been made.
    w, _ = logit(["blue", "elo", "lead", "synergy", "form"], m)
    swing = 100 * (1 / (1 + np.exp(-(w["synergy"] * m.synergy + w["form"] * m.form))) - 0.5)
    win = {k: round(v, 4) for k, v in w.items()} | dict(
        typical_swing=round(float(swing.abs().median()), 1),
        p90_swing=round(float(swing.abs().quantile(0.9)), 1),
        holdout_logloss=hold,
        holdout_games=len(te),
    )
    order = [
        "fit",
        "synergy",
        "balance",
        "contested",
        "counterpick",
        "xfactor",
        "comfort",
        "lead",
        "form",
        "duos",
        "firstpick",
    ]
    out.sort(key=lambda o: order.index(o["id"]))
    write_json(WEB / "src" / "data" / "beliefs.json", dict(beliefs=out, win=win), indent=1)
    for o in out:
        print(
            o["id"], o["verdict"], {k: v for k, v in o.items() if k not in ("id", "claim", "verdict", "text", "unit")}
        )
    print("win model", win)


def last_pick_rule(ss, profile):
    """When a draft is nearly all-physical after four picks, how often is the fifth a magic champion?"""
    phys, weight = profile.phys, profile.weight
    heavy, other = [], []
    for s in ss:
        for g in s["games"]:
            for t in (g["blue"], g["red"]):
                c = [x for k, tm, x in g["actions"] if k == "pick" and tm == t]
                if len(c) != 5:
                    continue
                four = np.array(c[:4])
                sh = (weight[four] * phys[four]).sum() / weight[four].sum()
                (heavy if sh > 0.75 else other).append(phys[c[4]] < 0.5)
    return [round(100 * float(np.mean(heavy))), round(100 * float(np.mean(other))), len(heavy)]


if __name__ == "__main__":
    main()
