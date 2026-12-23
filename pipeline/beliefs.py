"""Things people say about drafting, tested on every game in the data.

Each test controls for how good the teams (or players) are, because good teams make every habit look smart.
Results go to web/src/data/beliefs.json and are shown in the app next to the forecasts, including the ones that failed.
The questions about synergy, AP/AD balance, "X factor" counters, late bans and what LCK and LPL can teach came from Alp,
before the numbers were known; so did the prediction that jungle would run out of picks first.
"""

from __future__ import annotations

import pickle
from collections import Counter

import forecast as F
import numpy as np
import pandas as pd
from backtest import WARMUP
from scipy import optimize, sparse
from state import HALF_LIFE, KEY, OUT, ROLES, WEB, Book, Decay, background, load, read_json, series_list, write_json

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
KINDS = dict(best=("top",), others=("west", "major"), regional=("low",))


class Sources(Book):
    """The same book, which also remembers where a champion's strength was learned."""

    def __init__(self, n, *profile):
        self.by_source = {k: Decay((n, 2), HALF_LIFE["slow"]) for k in KINDS}
        self.read = Counter()
        super().__init__(n, *profile)

    def learn(self, g):
        super().learn(g)
        source = next(k for k, kinds in KINDS.items() if g.kind in kinds)
        self.read[source] += 1
        c = np.array(g.seats)
        side = np.where(np.arange(10) < 5, 1.0, -1.0)[c >= 0]
        self.by_source[source].add(g.day, (c[c >= 0], 0), side * g.over)
        self.by_source[source].add(g.day, (c[c >= 0], 1))

    def strength_from(self, source, day):
        v = self.by_source[source].at(day)
        return v[:, 0] / (v[:, 1] + 20.0)


def tables(ss, profile, n):
    """Two tables: every game with draft features known beforehand (blue minus red), and every pick with what spoke for it.

    The voices behind a pick are in units of the forecast, compared with the champions that were realistic at that moment.
    Their weights come from what pros pick, never from who won, so holding them against results is a fair test.
    """
    w = pickle.loads((OUT / "backtest.pkl").read_bytes())["w"]
    at = {k: i for i, k in enumerate(F.WHAT_LIVE)}
    book, rows, picks = Sources(n, *profile), [], []
    for si, s in enumerate(ss):
        if si < WARMUP:
            book.write(s)
            continue
        sn, won = F.Snapshot(book, s), Counter()
        source = {k: book.strength_from(k, sn.day) for k in KINDS}
        # How open it is where a champion will be played: 0 if everybody plays it in one lane, 0.5 if in two alike.
        flex = 1 - sn.fill_share.max(0)
        for g in s["games"]:
            blue, red = g["blue"], g["red"]
            f = {}
            for t in (blue, red):
                c = np.array([g["lineup"][t][r][2] for r in range(5)])
                f[t] = dict(
                    synergy=np.mean([sn.drafted_with(r, c[q], q)[c[r]] for r in range(5) for q in range(r)]),
                    contested=sn.contested[c].sum(),
                    strength=sn.strength[c].sum(),
                    flex=flex[c].sum(),
                    **{k: v[c].sum() for k, v in source.items()},
                )
            ahead = won[blue] - won[red]
            won[g["winner"]] += 1
            phys = {t: [g["lineup"][t][r][2] for r in range(5)] for t in (blue, red)}
            phys = {t: float((book.weight[c] * book.phys[c]).sum() / book.weight[c].sum()) for t, c in phys.items()}
            rows.append(
                dict(
                    date=s["date"],
                    game_id=g["game_id"],
                    sid=s["series_id"],
                    no=g["no"],
                    blue_id=blue,
                    red_id=red,
                    y=float(g["winner"] == blue),
                    blue=1.0,
                    fp=(1.0 if g["first_pick"] == blue else -1.0) if g["drafted"] else np.nan,
                    elo=(book.elo[blue] - book.elo[red]) / 100,
                    phys_b=phys[blue],
                    phys_r=phys[red],
                    best_of=s["best_of"],
                    ahead=ahead,
                    lead=ahead if s["best_of"] == 5 else 0,
                    **{k: f[blue][k] - f[red][k] for k in f[blue]},
                )
            )
        for d in F.decisions(s, n):
            if d.kind == "ban" or d.role is None or not d.game["drafted"]:
                continue
            m, r, c = d.at, d.role, d.champ
            X, ww = F.what_live(sn, m, r), F.pick_weights(w, "live", m.game, m.slot)
            p = F.softmax_masked(X @ ww, sn.legal(m.our_players[r], r, m.open))
            voice = lambda *clues: sum(F.edge(X[:, at[k]] * ww[at[k]], p, c) for k in clues)
            fit, strong = F.edge(F.fit_of(X, ww), p, c), F.edge(sn.strength, p, c)
            picks.append(
                dict(
                    sid=s["series_id"],
                    no=m.game,
                    team=m.us,
                    fit=fit,
                    strong=strong,
                    meta=voice("hot", "contested"),
                    habit=voice("pool", "targeted"),
                    star_fit=float(fit > F.STARS["fits"]),
                    star_strong=float(strong > F.STARS["strong"]),
                )
            )
        book.write(s)
    games, picks = pd.DataFrame(rows), pd.DataFrame(picks)
    names = [c for c in picks if c not in ("sid", "no", "team")]
    t = picks.groupby(["sid", "no", "team"])[names].sum().reset_index()
    sides = games.merge(t.rename(columns=dict(team="blue_id")), on=["sid", "no", "blue_id"])
    sides = sides.merge(t.rename(columns=dict(team="red_id")), on=["sid", "no", "red_id"], suffixes=("", "_red"))
    for k in names:
        sides[k] -= sides[k + "_red"]
    return games, sides, picks, book.read


def lane_table(games, undrafted):
    """Every lane of every game: who played what, their gold lead at 15:00, and who picked second."""
    pl = pd.read_parquet(OUT / "players_roles.parquet")
    pl = (
        pl[pl.role.notna() & pl.champion.notna() & (pl.champion != "")]
        .merge(games[[*KEY, "date"]], on=KEY)
        .sort_values(["date", "series_id"])
    )
    seen, total, prev, career = Counter(), Counter(), [], []
    for _, s in pl.groupby("series_id", sort=False):
        prev += [seen[r.player_id, r.champion] for r in s.itertuples()]
        career += [total[r.player_id] for r in s.itertuples()]
        seen.update(zip(s.player_id, s.champion))
        total.update(s.player_id)
    pl["prev"], pl["career"] = prev, career
    snaps = pd.read_parquet(OUT / "snaps.parquet")
    g15 = snaps[(snaps.t >= 870) & (snaps.t <= 905)].sort_values("t").drop_duplicates([*KEY, "player_id"], keep="last")
    order = pd.read_parquet(OUT / "drafts.parquet").query("action == 'pick'")[[*KEY, "champion", "seq"]]
    order = order[~order.game_id.isin(undrafted)]
    L = (
        pl.drop(columns=["gold"])
        .merge(g15[[*KEY, "player_id", "gold"]], on=[*KEY, "player_id"])
        .merge(order, on=[*KEY, "champion"], how="left")
    )
    keep = [*KEY, "role", "team_id", "player_id", "champion", "gold", "prev", "career", "seq"]
    a = L[keep].merge(L[keep], on=[*KEY, "role"], suffixes=("", "_o"))
    a = a[a.team_id < a.team_id_o].reset_index(drop=True)
    a["gd"] = a.gold - a.gold_o
    return pl, a


def last_pick_rule(ss, profile):
    """When a draft is nearly all-physical after four picks, how often is the fifth a magic champion?"""
    phys, weight = profile.phys, profile.weight
    heavy, other = [], []
    for s in ss:
        for g in s["games"]:
            for t in (g["blue"], g["red"]) if g["drafted"] else ():
                c = [x for k, tm, x in g["actions"] if k == "pick" and tm == t]
                if len(c) == 5:
                    four = np.array(c[:4])
                    share = (weight[four] * phys[four]).sum() / weight[four].sum()
                    (heavy if share > 0.75 else other).append(phys[c[4]] < 0.5)
    return [round(100 * float(np.mean(heavy))), round(100 * float(np.mean(other))), len(heavy)]


# ------------------------------------------------------------------------------------------------------ the tests
def main():
    games, drafts, players, champs = load()
    n = len(champs)
    ss = series_list(games, drafts, players, champs)
    profile = background(players, champs)
    m, q, picks, read = tables(ss, profile, n)
    undrafted = {g["game_id"] for s in ss for g in s["games"] if not g["drafted"]}
    reasons = read_json(OUT / "reasons.json")
    control = ["blue", "elo", "lead"]
    out = []
    say = lambda **k: out.append(k)

    def effect(table, column, unit=None):
        """Win-rate points for one standard deviation of a difference between two drafts, or for one `unit` of it."""
        z = table.assign(z=table[column] / (unit or table[column].std()))
        b, se = logit([*control, "z"], z)
        return points(b["z"], se["z"])

    if profile.outside:  # without the other leagues there is nothing to say about them
        sources = {k: effect(m, k) for k in KINDS}
        say(
            id="strength",
            claim="What wins in LCK and LPL wins here",
            verdict="holds",
            n=f"{len(m):,} games here, {sum(read.values()):,} everywhere",
            effect=effect(m, "strength"),
            star=effect(q, "star_strong", 1.0),
            sources=sources,
            read={k: read[k] for k in KINDS},
            unit="win-rate points for a clearly stronger set of champions",
            text="The best draft signal in the data: champions that keep winning more than their teams' strength promises. LCK, LPL and the internationals teach the most per game, and other first divisions almost nothing. It is their results that count, not their popularity: giving their picks extra weight made the forecasts worse.",
        )

    b, se = logit([*control, "star_fit", "star_strong"], q)
    voices = ["fit", "strong", "meta", "habit"]
    spread = {k: float(q[k].std()) for k in voices}
    bv, sv = logit([*control, *voices], q.assign(**{k: q[k] / spread[k] for k in voices}))
    per, _ = logit([*control, "fit", "strong"], q)
    say(
        id="fit",
        claim="Pick what fits the draft, not what is popular",
        verdict="holds",
        n=f"{len(q):,} games",
        effect=points(b["star_fit"], se["star_fit"]),
        voices={k: points(bv[k], sv[k]) for k in voices},
        per_unit={k: round(25 * per[k], 2) for k in ("fit", "strong")},
        share={k: round(100 * float(picks[k].mean())) for k in ("star_fit", "star_strong")},
        unit="win-rate points per pick that fits very well",
        text="Of the four voices behind a pick, how strong the champion is and how well it fits the draft are linked to winning. How popular it is and how much the player likes it are not. That is why the stars ask for strength and fit.",
    )

    top1 = lambda k: round(reasons["picks"][k][1], 1)
    say(
        id="synergy",
        claim="Synergy matters more than the meta",
        verdict="holds",
        n="4,430 picks of 2026",
        accuracy=[top1("all"), top1("team"), top1("meta")],
        winning=effect(m, "synergy"),
        unit="of exact picks forecast: with everything, without synergy, without popularity",
        text="It is what pros draft by. Hide who a champion goes with and the forecast loses far more than when you hide how popular it is. Both teams do it, though, so having more synergy than the other side is not an edge by itself.",
    )

    top5 = lambda k: round(reasons["bans"][k][2], 1)
    say(
        id="latebans",
        claim="The last two bans are a different game",
        verdict="holds",
        n="2026 bans",
        early=[top5("first three, all"), top5("first three, no board")],
        late=[top5("last two, all"), top5("last two, no board")],
        unit="of bans in the forecast's top five: with the draft in view, and without",
        text="The first three bans answer the last game, the meta and the players: hiding the draft changes nothing. The last two are read off the board, down to who the other side would pick next and into whom. So Undercut never reads a late ban as a sign that a champion is strong.",
    )

    share = np.r_[m.phys_b, m.phys_r]
    lop = int(((share > 0.85) | (share < 0.25)).sum())
    normal = float(((share >= 0.35) & (share <= 0.75)).mean())
    say(
        id="balance",
        claim="Keep AP and AD damage balanced",
        verdict="rule",
        n=f"{len(share):,} drafts",
        share=[round(100 * normal), lop],
        last=last_pick_rule(ss, profile),
        unit="of drafts are 35-75% physical",
        text=f"Pros treat this as law, so there is nothing to win or lose from it: only {lop} of {len(share):,} drafts {'was' if lop == 1 else 'were'} truly one-sided. Undercut uses it to forecast the next pick and warns you if your draft leaves the normal range.",
    )

    say(
        id="flex",
        claim="Flex picks win drafts",
        verdict="nothing",
        n=f"{len(m):,} games",
        effect=effect(m, "flex"),
        unit="win-rate points for a clearly more flexible draft",
        text="Champions that can go to several lanes keep the other side guessing, but drafts with more of them do not win more. Undercut never decides too early where a flex pick goes, and lets the coach say it.",
    )

    say(
        id="contested",
        claim="Get more of the contested meta champions",
        verdict="nothing",
        n=f"{len(m):,} games",
        effect=effect(m, "contested"),
        unit="win-rate points for a clearly more contested draft",
        text="Pick and ban rate tells you what teams want, not what wins.",
    )

    pl, lanes = lane_table(games, undrafted)
    pl["known"] = (pl.prev >= 3).astype(float)
    t = pl.groupby([*KEY, "team_id"]).agg(known=("known", "sum"), career=("career", "min")).reset_index()
    side = lambda team, k: t.rename(columns=dict(team_id=team, known=f"k{k}", career=f"c{k}")).drop(columns=KEY[:2])
    e = m.merge(side("blue_id", "b"), on=["game_id", "blue_id"]).merge(side("red_id", "r"), on=["game_id", "red_id"])
    e = e[(e.cb >= 15) & (e.cr >= 15)]
    x = lanes[(lanes.career >= 15) & (lanes.career_o >= 15)].copy()
    x["edge"] = (x.prev >= 3).astype(float) - (x.prev_o >= 3).astype(float)
    say(
        id="comfort",
        claim="Push players off their comfort picks and they lose",
        verdict="nothing",
        n=f"{len(e):,} games, {len(x):,} lanes",
        effect=effect(e.assign(edge=e.kb - e.kr), "edge", 1.0),
        gold=interval(*lane_effect(x, "edge")),
        unit="win-rate points per extra comfort pick",
        text="Lane gold is dead even between champions a player has shown three or more times and ones they have barely shown, and any effect on winning is too small to separate from luck. Ban what is likely, not what is familiar.",
    )

    lanes["later"] = np.sign(lanes.seq - lanes.seq_o)
    cp = {r: interval(*lane_effect(lanes[(lanes.role == r) & lanes.later.notna()], "later"), k=2) for r in ROLES}
    say(
        id="counterpick",
        claim="Save the counterpick for top",
        verdict="nothing",
        n=f"{int(lanes.later.notna().sum()) // 5:,} games per role",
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
        x = long[long.role == r1][[*KEY, "t", "c", "v"]].merge(
            long[long.role == r2][[*KEY, "t", "c", "v"]], on=[*KEY, "t"], suffixes=("1", "2")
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

    z = m[(m.date >= "2026") & m.fp.notna()]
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

    # The win model that ships: strength of the teams, side, series score, strength of the champions. Learned on 2025, checked on 2026.
    tr, te = m[m.date < "2026"], m[m.date >= "2026"]
    hold = {}
    for name, cols in {
        "team strength and side": ["blue", "elo"],
        "+ series score": control,
        "+ contested meta picks": [*control, "contested"],
        "+ synergy": [*control, "synergy"],
        "+ champion strength": [*control, "strength"],
    }.items():
        w, _ = logit(cols, tr)
        hold[name] = round(
            log_loss(1 / (1 + np.exp(-te[cols].to_numpy(float) @ np.array([w[c] for c in cols]))), te.y.to_numpy()), 4
        )
    # Four coefficients on more than 1,600 games: refitting on everything is safe once the check above has been made.
    w, _ = logit([*control, "strength"], m)
    swing = 100 * (1 / (1 + np.exp(-w["strength"] * m.strength)) - 0.5)
    win = {k: round(v, 4) for k, v in w.items()} | dict(
        typical_swing=round(float(swing.abs().median()), 1),
        p90_swing=round(float(swing.abs().quantile(0.9)), 1),
        holdout_logloss=hold,
        holdout_games=len(te),
    )
    write_json(WEB / "src" / "data" / "beliefs.json", dict(beliefs=out, win=win), indent=1)
    for o in out:
        print(
            o["id"], o["verdict"], {k: v for k, v in o.items() if k not in ("id", "claim", "verdict", "text", "unit")}
        )
    print("win model", win)


if __name__ == "__main__":
    main()
