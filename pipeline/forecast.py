"""Forecast what a team drafts next.

Three small, readable models. Each is a softmax choice model (a "conditional logit"), so every forecast
is a sum of named clues. That is what lets the app say *why*, and lets the same arithmetic run in a
browser with no server.

  WHO   which role a team fills at this step
  WHAT  which champion that role's player takes, among champions still legal under Fearless
  BAN   which champion a team removes

Gradient-boosted trees on the same evidence do a point or two better on the held-out season (pipeline/ceiling.py),
but they cannot say why, so the model that can explain itself is the one that ships.
"""

from __future__ import annotations

import itertools

import numpy as np
from state import Book, phase_of

MIX = dict(own=0.35, meta=0.45, league=0.12, alike=0.08)  # tuned on 2025 only

WHAT_LIVE = ["pool", "hot", "contested", "rebanned", "synergy", "versus", "timing", "lane", "balance", "targeted"]
WHAT_PRE = ["pool", "hot", "hot_league", "contested", "never", "rebanned"]
WHO = ["order", "order_team", "answer", "quality"]
BAN = ["their_pick", "ban_meta", "ban_habit", "ban_repeat", "own_pick", "contested", "form", "aimed"]


# Clues about the draft on the board, as opposed to the player or the meta. They are what the stars in the app measure.
CONTEXT = ["synergy", "versus", "lane", "timing", "balance"]
STARS = dict(fits=0.1, fits_well=0.8, rivals=15)

LATE = 3  # from this game on, a second set of WHAT weights applies


PICK_ORDER = "FSSFFSSFFS"  # F: the team with first pick


def picks_left(first, slot):
    """Phases of the picks a team still has to make, for example [0, 1, 1, 2, 2] for the first team at the start."""
    return [phase_of(k) for k in range(slot, 10) if (PICK_ORDER[k] == "F") == first]


def pick_weights(w, part, game_no, slot=0):
    """What teams look at changes as options run out, so the weights depend on the stage.

    Within a draft: how contested a champion is matters most for the first three picks, fit with the draft most for the
    last four. Across a Fearless series: from Game 3 the obvious picks are burned and popularity loses most of its pull.
    Both splits were chosen on 2025 alone (learn on the first part of the season, judge on the rest).
    """
    late = int(game_no >= LATE)
    return w["live"][late][phase_of(slot)] if part == "live" else w["pre"][late]


def renorm(v, mask):
    """Share of the *remaining* pool: the one line that keeps a report fresh as Fearless eats champions."""
    w = np.where(mask, v, 0.0)
    return w / (w.sum() + 1e-9)


def share(v):
    return v / (v.sum(-1, keepdims=True) + 1e-9)


def softmax_masked(u, mask):
    u = np.where(mask, u, -1e9)
    u = u - u.max(-1, keepdims=True)
    e = np.exp(u) * mask
    return e / (e.sum(-1, keepdims=True) + 1e-12)


def lift(joint, expected, k):
    """log(seen together / expected by chance), shrunk towards 0 when games are few."""
    return np.log((joint + k) / (expected + k))


class Snapshot:
    """Frozen view of the Book before a series starts."""

    def __init__(self, book: Book, series):
        now = series["date"]
        book.catch_up(now)
        self.now, self.n, self.book = now, book.n, book
        lg = series["league"]
        self.meta = share(book.meta.at(now))
        self.meta_fast = share(book.meta_fast.at(now))
        self.league = share(book.league[lg].at(now))
        self.league_fast = share(book.league_fast[lg].at(now))
        games = max(book.n_games.at(now)[0], 1.0)
        self.presence = np.minimum(1.0, book.presence.at(now) / games)
        self.ban_rate = np.minimum(1.0, book.meta_ban.at(now) / games)
        self.fill = book.fill.at(now)
        self.fill_share = (self.fill + 1e-6) / (self.fill + 1e-6).sum(0, keepdims=True)
        self.sim = [book.alike(r, now) for r in range(5)]
        long_games = book.long_games.at(now)[0] + 1e-9
        rate = book.pick_all.at(now) / long_games
        expect = np.outer(rate, rate) * 0.5
        self.syn = lift(book.pair.at(now) / long_games, expect, 6.0 / long_games)
        self.vs = lift(book.versus.at(now) / long_games, expect, 6.0 / long_games)
        lane = book.lane.at(now)
        per = lane.sum(2)
        self.lane = np.stack([lift(lane[r], np.outer(per[r], per[r]) / (per[r].sum() + 1e-9), 1.5) for r in range(5)])
        ph, pa = book.phase.at(now), share(book.phase_all.at(now))
        self.timing = np.log((ph + 4 * pa) / (ph.sum(1, keepdims=True) + 4) / (pa + 1e-9) + 1e-9)
        self.slot_role = book.slot_role.at(now)
        form = book.form.at(now)
        self.form = form[:, 0] / (form[:, 1] + 20.0)
        self.phys, self.weight = book.phys, book.weight
        self._own = {}

    def own(self, pid, r):
        """(45-day share, games played per champion, effective recent games, what similar players use)"""
        if pid not in self._own:
            b = self.book
            v, slow = b.own[pid].at(self.now), b.own_long[pid].at(self.now)
            alike = share((slow / (slow.sum() + 1.0)) @ self.sim[r])
            self._own[pid] = (v / (v.sum() + 1.0), b.raw[pid].copy(), v.sum(), alike)
        return self._own[pid]

    def aimed_at(self, team):
        """Bans that opponents aimed at a team, per champion, and the recent games they come from."""
        return self.book.team_banned[team].at(self.now), self.book.team_games[team].at(self.now)[0]

    def targeted(self, team, pid):
        """How often opponents ban each champion against this team, for champions this player has shown on stage.

        A pick that is always banned never shows up in a player's record. The bans are the only trace it leaves.
        """
        bans, games = self.aimed_at(team)
        return bans / (games + 2.0) * (self.book.own_long[pid].at(self.now) > 0.3)

    def pool(self, pid, r, avail):
        """The remaining pool: this player's habits, blended with what the role plays right now."""
        own, _, _, alike = self.own(pid, r)
        return (
            MIX["own"] * renorm(own, avail)
            + MIX["meta"] * renorm(self.meta[r], avail)
            + MIX["league"] * renorm(self.league[r], avail)
            + MIX["alike"] * renorm(alike, avail)
        )

    def legal(self, pid, r, avail):
        """Somebody has played it in this role, or this player has."""
        return avail & ((self.fill[r] > 0.05) | (self.own(pid, r)[1] > 0))


def what_pre(sn: Snapshot, pid, r, avail, rebanned):
    raw = sn.own(pid, r)[1]
    return np.stack(
        [
            np.log(sn.pool(pid, r, avail) + 0.002),
            np.log(renorm(sn.meta_fast[r], avail) + 0.002),
            np.log(renorm(sn.league_fast[r], avail) + 0.002),
            np.log(sn.presence + 0.02),
            (raw == 0).astype(float),
            rebanned.astype(float),
        ],
        1,
    )


def damage_need(sn: Snapshot, allies):
    """How lopsided the draft is so far: > 0 means too much physical damage already, so magic is welcome."""
    if len(allies) == 0:
        return 0.0
    w = sn.weight[allies]
    return float((w * (sn.phys[allies] - 0.55)).sum())


def what_live(sn: Snapshot, team, pid, r, avail, rebanned, slot, allies, enemies, enemy_laner):
    zero = np.zeros(sn.n)
    return np.stack(
        [
            np.log(sn.pool(pid, r, avail) + 0.002),
            np.log(renorm(sn.meta_fast[r], avail) + 0.002),
            np.log(sn.presence + 0.02),
            rebanned.astype(float),
            sn.syn[:, allies].mean(1) if len(allies) else zero,
            sn.vs[:, enemies].mean(1) if len(enemies) else zero,
            sn.timing[:, phase_of(slot)],
            sn.lane[r][:, enemy_laner] if enemy_laner is not None else zero,
            -damage_need(sn, allies) * (sn.phys - 0.55) * sn.weight * 100,
            sn.targeted(team, pid),
        ],
        1,
    )


def fit_edge(X, w, p, c):
    """How much the draft on the board speaks for champion `c`, against the other champions that are realistic now."""
    at = [WHAT_LIVE.index(k) for k in CONTEXT]
    v = (X[:, at] * w[at]).sum(1)
    return float(v[c] - v[np.argsort(-p)[: STARS["rivals"]]].mean())


def look_ahead(sn: Snapshot, seats, used, first, last, w, draft=None):
    """Play the rest of a series forward in expectation.

    `seats` is ten (player, role) pairs. Each champion carries a chance of still being open; every pick a player is
    likely to make lowers it for everybody else, in both teams, for the rest of the series. Deterministic, so the
    app can redo it on every click. Returns per game: chance open at the start, and each seat's pick chances.

    `draft` describes the game in progress, if there is one: `picked` and `banned` masks, and `empty`, the chance that
    each seat has not picked yet. A pick is then gone for good, while a banned champion only sits this game out.
    """
    a = (~used).astype(float)
    fixed = []
    for pid, r in seats:
        own, raw, _, alike = sn.own(pid, r)
        fixed.append((own, alike, r, ((sn.fill[r] > 0.05) | (raw > 0)).astype(float), (raw == 0).astype(float)))
    out = []
    for game in range(first, last + 1):
        p = dict(zip(WHAT_PRE, pick_weights(w, "pre", game)))
        start, picks = a.copy(), []
        live = draft if game == first else None
        if live is not None:
            a = np.where(live["picked"], 0.0, a)
        for seat, (own, alike, r, ok, never) in enumerate(fixed):
            can = a if live is None else np.where(live["banned"], 0.0, a)
            left = lambda v: v * can / ((v * can).sum() + 1e-9)
            pool = (
                MIX["own"] * left(own)
                + MIX["meta"] * left(sn.meta[r])
                + MIX["league"] * left(sn.league[r])
                + MIX["alike"] * left(alike)
            )
            # `pool` already carries the chance of being open, so compare champions as if each were open
            with np.errstate(divide="ignore", invalid="ignore"):
                lift_ = np.where(can > 1e-6, 1 / np.maximum(can, 1e-6), 0.0)
            u = (
                p["pool"] * np.log(pool * lift_ + 0.002)
                + p["hot"] * np.log(left(sn.meta_fast[r]) * lift_ + 0.002)
                + p["hot_league"] * np.log(left(sn.league_fast[r]) * lift_ + 0.002)
                + p["contested"] * np.log(sn.presence + 0.02)
                + p["never"] * never
            )
            e = np.exp(u - u.max()) * ok * can
            q = e / (e.sum() + 1e-12)
            if live is not None:
                q = q * live["empty"][seat]
            picks.append(q)
            a = np.maximum(a - q, 0.0)
        out.append((start, picks))
    return out


def chance_played(gap, best_of, score, last, w):
    """How likely each game from the next one to `last` is to be played at all.

    `gap` is the rating difference in hundreds and `score` the games won so far, both seen from the same team. In
    best-of-fives the team in front keeps winning more than the ratings say, so few of them reach Game 5.
    """
    need, first = best_of // 2 + 1, sum(score) + 1
    lead = w["lead"] if best_of == 5 else 0.0
    out, states = [], {tuple(score): 1.0}
    for _ in range(first, last + 1):
        states = {k: v for k, v in states.items() if max(k) < need}
        out.append(sum(states.values()))
        nxt = {}
        for (x, y), v in states.items():
            p = 1 / (1 + np.exp(-(w["elo"] * gap + lead * (x - y))))
            nxt[x + 1, y] = nxt.get((x + 1, y), 0.0) + v * p
            nxt[x, y + 1] = nxt.get((x, y + 1), 0.0) + v * (1 - p)
        states = nxt
    return out


def later_want(ahead, played, mine):
    """If a champion survives the current game: the chance this team plays it in one of the games that follow.

    `mine` lists the team's seats. A Game 5 that may never happen counts for less than Game 2, and in the last game
    of a series there is no later, which is how the advice shifts from hoarding to winning as the series runs out.
    """
    if len(ahead) < 2:
        return np.zeros(len(ahead[0][0]))
    total = sum(played[k] * sum(ahead[k][1][i] for i in mine) for k in range(1, len(ahead)))
    return np.minimum(1.0, total / np.maximum(ahead[1][0], 1e-6))


def role_posterior(sn: Snapshot, picks, pids):
    """P(champion i plays role r), from the champions and players alone, so flex picks stay ambiguous like on stage."""
    if not picks:
        return np.zeros((0, 5))
    w = np.stack(
        [sn.fill_share[:, c] + np.array([0.6 * sn.own(pids[r], r)[0][c] for r in range(5)]) + 1e-4 for c in picks]
    )
    post, total = np.zeros((len(picks), 5)), 0.0
    for perm in itertools.permutations(range(5), len(picks)):
        p = 1.0
        for i, r in enumerate(perm):
            p *= w[i, r]
        total += p
        for i, r in enumerate(perm):
            post[i, r] += p
    return post / total


def likely_laner(post, picks, r):
    """The enemy champion we are fairly sure (>50%) is this role's opponent, else None."""
    if len(picks) == 0:
        return None
    i = int(np.argmax(post[:, r]))
    return picks[i] if post[i, r] > 0.5 else None


def who_matrix(sn: Snapshot, team, slot, enemy_post, best):
    """One row of evidence per role."""
    prior = share(sn.slot_role[slot] + 0.5)
    mine = sn.book.team_slot_role[team].at(sn.now)[slot]
    team_prior = (mine + 3 * prior) / (mine.sum() + 3)
    answered = enemy_post.sum(0) if len(enemy_post) else np.zeros(5)
    return np.stack([np.log(prior + 0.01), np.log(team_prior + 0.01), answered, best], 1)


def ban_matrix(sn: Snapshot, team, enemy, their_pick, my_pick, banned_before, avail):
    hab = sn.book.team_ban[team].at(sn.now)
    bans, games = sn.aimed_at(enemy)
    return np.stack(
        [
            np.log(their_pick + 0.003),
            np.log(sn.ban_rate + 0.01),
            np.log(renorm(hab, avail) * (hab.sum() / (hab.sum() + 10)) + 0.003),
            banned_before.astype(float),
            np.log(my_pick + 0.003),
            np.log(sn.presence + 0.02),
            sn.form * 10,
            np.log((bans + 4 * sn.ban_rate) / (games + 4) + 0.01),  # what everybody bans against them
        ],
        1,
    )


def fit_choice(X, mask, y, l2=3.0, iters=300, toward=None):
    """Maximum-likelihood softmax choice model by L-BFGS. X: (N, C, F), mask: (N, C), y: (N,).

    `toward` pulls the weights to an earlier fit instead of to zero, so a small slice of the data borrows from the whole.
    """
    from scipy.optimize import minimize

    sd = X[mask].std(0) + 1e-6
    Z = (X / sd).astype(np.float32)
    idx = np.arange(len(y))
    home = np.zeros(X.shape[2]) if toward is None else toward * sd

    def nll(w):
        u = np.where(mask, Z @ w.astype(np.float32), -1e9)
        u -= u.max(1, keepdims=True)
        e = np.exp(u) * mask
        p = e / e.sum(1, keepdims=True)
        loss = -np.log(p[idx, y] + 1e-12).sum() + 0.5 * l2 * ((w - home) @ (w - home))
        grad = np.einsum("nc,ncf->f", p, Z, optimize=True) - Z[idx, y].sum(0)
        return float(loss), grad.astype(np.float64) + l2 * (w - home)

    return minimize(nll, home, jac=True, method="L-BFGS-B", options=dict(maxiter=iters)).x / sd


def fit_logit(X, y, l2=1e-3):
    """Plain logistic regression without an intercept (every column is one team minus the other)."""
    from scipy.optimize import minimize

    return minimize(
        lambda b: np.logaddexp(0, -(2 * y - 1) * (X @ b)).sum() + l2 * (b @ b), np.zeros(X.shape[1]), method="BFGS"
    ).x
