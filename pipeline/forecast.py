"""Forecast what a team drafts next.

Three small, readable models. Each is a softmax choice model (a "conditional logit"), so every forecast
is a sum of named clues. That is what lets the app say *why*, and lets the same arithmetic run in a
browser with no server.

  WHO   which role a team fills at this step
  WHAT  which champion that role's player takes, among champions still legal under Fearless
  BAN   which champion a team removes

Gradient-boosted trees on the same evidence do no better on later drafts (pipeline/ceiling.py), and they cannot say why.
"""

from __future__ import annotations

import itertools
from collections import defaultdict
from typing import NamedTuple

import numpy as np
from state import Book, phase_of

MIX = dict(own=0.35, meta=0.45, home=0.12, alike=0.08)  # tuned on 2025 only

WHAT_LIVE = [
    "pool",
    "hot",
    "contested",
    "rebanned",
    "winning",
    "abroad",
    "wanted",
    "targeted",
    "synergy",
    "partner",
    "versus",
    "lane",
    "timing",
    "balance",
]
WHAT_PRE = ["pool", "hot", "contested", "rebanned", "winning", "abroad"]
WHO = ["order", "order_team", "answer", "pull"]
BAN = [
    "their_pick",
    "their_roles",
    "their_comfort",
    "their_winning",
    "aimed",
    "ban_repeat",
    "ban_meta",
    "ban_habit",
    "contested",
    "abroad",
    "own_pick",
]

# Clues about the draft on the board, as opposed to the player or the meta: together they say how well a champion fits.
CONTEXT = ["synergy", "partner", "versus", "lane", "timing", "balance"]
# A pick earns one star each if the player has played it, if it fits this draft, and if it has been winning. The last two
# compare it with the champions that are realistic now, and are linked to winning games (pipeline/beliefs.py).
STARS = dict(played=3, fits=0.8, strong=0.02, rivals=15)

LATE = 3  # from this game on, a second set of WHAT weights applies
FEW = 1.5  # games' worth of doubt about a pair of champions
PICK_ORDER = "FSSFFSSFFS"  # F: the team with first pick


# ------------------------------------------------------------------------------------------------- the draft itself
class Moment(NamedTuple):
    """One moment in a draft, seen from the team about to act. The browser engine uses the same shape."""

    us: str
    them: str
    our_players: list  # ids in role order
    their_players: list
    open: np.ndarray  # champions that are still legal
    rebanned: np.ndarray  # banned in an earlier game of this series
    game: int
    slot: int  # picks made so far by both teams
    first: bool  # do we have first pick?
    ours: list  # our champions so far, in the order we picked them
    theirs: list

    def flip(self):
        """The same moment, seen from the other team."""
        return self._replace(
            us=self.them,
            them=self.us,
            our_players=self.their_players,
            their_players=self.our_players,
            first=not self.first,
            ours=self.theirs,
            theirs=self.ours,
        )


class Decision(NamedTuple):
    kind: str  # "pick" or "ban"
    champ: int
    role: int | None  # role the champion ended up in
    at: Moment
    step: int  # position in the draft, bans included
    bans: int  # bans made so far by both teams
    before: np.ndarray  # what this team banned in earlier games of the series
    game: dict


def decisions(s, n):
    """Every ban and pick of a series in order, each with the board as it stood at that moment."""
    used, rebanned = np.zeros(n, bool), np.zeros(n, bool)
    before = defaultdict(lambda: np.zeros(n, bool))
    for g in s["games"]:
        teams = [g["blue"], g["red"]]
        players = {t: [g["lineup"][t][r][0] for r in range(5)] for t in teams}
        gone, picks, bans = used.copy(), {t: [] for t in teams}, []
        for step, (kind, t, c) in enumerate(g["actions"]):
            o = teams[1 - teams.index(t)]
            m = Moment(
                t,
                o,
                players[t],
                players[o],
                ~gone,
                rebanned,
                g["no"],
                len(picks[t]) + len(picks[o]),
                g["first_pick"] == t,
                list(picks[t]),
                list(picks[o]),
            )
            yield Decision(kind, c, g["role_of"].get((t, c)), m, step, len(bans), before[t].copy(), g)
            (picks[t] if kind == "pick" else bans).append(c if kind == "pick" else (t, c))
            gone[c] = True
        rebanned = rebanned.copy()
        for t, c in bans:
            rebanned[c] = before[t][c] = True
        used = used.copy()
        for t in teams:
            used[[g["lineup"][t][r][2] for r in range(5)]] = True


def kick_offs(s, n):
    """The start of every game of a series, seen from blue: (moment, game)."""
    seen = set()
    for d in decisions(s, n):
        if d.game["no"] not in seen:
            seen.add(d.game["no"])
            yield d.at if d.at.us == d.game["blue"] else d.at.flip(), d.game


def picks_left(first, slot):
    """Phases of the picks a team still has to make, for example [0, 1, 1, 2, 2] for the first team at the start."""
    return [phase_of(k) for k in range(slot, 10) if (PICK_ORDER[k] == "F") == first]


# ------------------------------------------------------------------------------------------------------- arithmetic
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


class Habit(NamedTuple):
    """What a player's own record says, in one role."""

    own: np.ndarray  # recent share of his games per champion
    played: np.ndarray  # stage games on each champion, ever
    alike: np.ndarray  # what players with a similar pool use
    winning: np.ndarray  # his recent results on each champion; 0 is even or unknown


class Snapshot:
    """Frozen view of the Book before a series starts."""

    def __init__(self, book: Book, series):
        self.day, self.n, self.book, self.league = series["day"], book.n, book, series["league"]
        book.catch_up(self.day)
        at = lambda counter: counter.at(self.day)
        self.meta, self.meta_fast = share(at(book.meta)), share(at(book.meta_fast))
        self.home = share(at(book.home[self.league]))
        self.contested = self.rate(book.wanted)
        self.early_ban, self.late_ban = self.rate(book.early_ban), self.rate(book.late_ban)
        self.world_ban = np.minimum(1.0, at(book.early_ban["all"]) / (at(book.recent["all"])[0] + 1e-9))
        self.fill = at(book.fill)
        self.fill_share = (self.fill + 1e-6) / (self.fill + 1e-6).sum(0, keepdims=True)
        self.together, self.against = at(book.together), at(book.against)
        self.seated, self.paired = at(book.seated), at(book.paired)[0]
        ph, pa = at(book.timing), share(at(book.timing_all))
        self.timing = np.log((ph + 4 * pa) / (ph.sum(1, keepdims=True) + 4) / (pa + 1e-9) + 1e-9)
        self.slot_role = at(book.slot_role)
        # Wins beyond expectation per game; 20 games of doubt keep a lucky week from looking like strength.
        self.strength, self.abroad = (v[:, 0] / (v[:, 1] + 20.0) for v in (at(book.strength), at(book.abroad)))
        self.phys, self.weight = book.phys, book.weight
        self._alike, self._habits, self._pairs, self._roles = {}, {}, {}, {}

    def rate(self, counts):
        """Share of recent games at home in which something happened to a champion; the world fills in for a quiet league."""
        games = {k: self.book.recent[k].at(self.day)[0] for k in (self.league, "all")}
        world = counts["all"].at(self.day) / (games["all"] + 1e-9)
        return np.minimum(1.0, (counts[self.league].at(self.day) + 2 * world) / (games[self.league] + 2))

    def habit(self, pid, r) -> Habit:
        if (pid, r) not in self._habits:
            b = self.book
            if r not in self._alike:
                self._alike[r] = b.alike(r, self.day)
            v, slow, lately = b.own[pid].at(self.day), b.own_long[pid].at(self.day), b.lately[pid].at(self.day)
            self._habits[pid, r] = Habit(
                v / (v.sum() + 1.0),
                b.raw[pid].copy(),
                share((slow / (slow.sum() + 1.0)) @ self._alike[r]),
                (lately[:, 0] + 2) / (lately[:, 1] + 4) - 0.5,
            )
        return self._habits[pid, r]

    def pool(self, pid, r, mask):
        """The remaining pool: this player's habits, blended with what the role plays right now."""
        h = self.habit(pid, r)
        return (
            MIX["own"] * renorm(h.own, mask)
            + MIX["meta"] * renorm(self.meta[r], mask)
            + MIX["home"] * renorm(self.home[r], mask)
            + MIX["alike"] * renorm(h.alike, mask)
        )

    def legal(self, pid, r, mask):
        """Somebody has played it in this role, or this player has."""
        return mask & ((self.fill[r] > 0.05) | (self.habit(pid, r).played > 0))

    def drafted_with(self, r, champ, q):
        """How much every champion in role `r` is drawn to `champ` in role `q` of the same team, see _pull."""
        return self._pull("with", self.together, r, champ, q)

    def drafted_into(self, r, champ, q):
        """The same for `champ` in role `q` of the other team. With q == r that is the lane opponent."""
        return self._pull("into", self.against, r, champ, q)

    def _pull(self, name, joint, r, champ, q):
        """log(seen in one draft / expected by chance), pulled towards 0 when games are few."""
        key = (name, r, champ, q)
        if key not in self._pairs:
            expected = self.seated[r] * self.seated[q, champ] / (2 * self.paired + 1e-9)
            self._pairs[key] = np.log((joint[r, q, :, champ] + FEW) / (expected + FEW))
        return self._pairs[key]

    def aimed_at(self, team, late=False):
        """Bans that opponents aimed at a team, per champion, and the recent games they come from."""
        return self.book.team_banned[late][team].at(self.day), self.book.team_games[team].at(self.day)[0]

    def targeted(self, team, pid):
        """How often opponents ban each champion against this team, for champions this player has shown on stage.

        A pick that is always banned never shows up in a player's record. The bans are the only trace it leaves.
        """
        bans, games = self.aimed_at(team)
        return bans / (games + 2.0) * (self.book.own_long[pid].at(self.day) > 0.3)

    def roles(self, picks, players):
        """P(champion i plays role r), from the champions and players alone, so flex picks stay ambiguous like on stage."""
        key = (*picks, *players)
        if key not in self._roles:
            self._roles[key] = role_posterior(
                [
                    self.fill_share[:, c] + 0.6 * np.array([self.habit(p, r).own[c] for r, p in enumerate(players)])
                    for c in picks
                ]
            )
        return self._roles[key]


SEATINGS = {k: np.array(list(itertools.permutations(range(5), k))) for k in range(1, 6)}


def role_posterior(weights):
    """Every way to seat the picks, weighted by how natural each seat is."""
    if not weights:
        return np.zeros((0, 5))
    w, k = np.stack(weights) + 1e-4, len(weights)
    seatings = SEATINGS[k]
    p = w[np.arange(k), seatings].prod(1)
    post = np.zeros((k, 5))
    np.add.at(post, (np.arange(k), seatings), p[:, None])
    return post / p.sum()


def empty_roles(roles):
    """Chance that each role still has to be picked."""
    return np.clip(1 - roles.sum(0), 0, 1)


# ----------------------------------------------------------------------------------------------- WHAT, the evidence
def log_share(v, mask):
    return np.log(renorm(v, mask) + 0.002)


def about_player(sn, m: Moment, r):
    """Clues that do not depend on the picks on the board: the player, the meta, the series so far."""
    pid = m.our_players[r]
    return dict(
        pool=np.log(sn.pool(pid, r, m.open) + 0.002),
        hot=log_share(sn.meta_fast[r], m.open),
        contested=np.log(sn.contested + 0.02),
        rebanned=m.rebanned.astype(float),
        winning=sn.habit(pid, r).winning,
        abroad=sn.abroad,
    )


def what_pre(sn: Snapshot, m: Moment, r):
    """Before the draft: what will this role end up on?"""
    clues = about_player(sn, m, r)
    return np.stack([clues[k] for k in WHAT_PRE], 1)


def damage_need(sn: Snapshot, allies):
    """How lopsided the draft is so far: > 0 means too much physical damage already, so magic is welcome."""
    if len(allies) == 0:
        return 0.0
    w = sn.weight[allies]
    return float((w * (sn.phys[allies] - 0.55)).sum())


def what_live(sn: Snapshot, m: Moment, r):
    """At this very pick: the same clues, plus how each champion fits the draft on the board."""
    clues = about_player(sn, m, r)
    mine, theirs = sn.roles(m.ours, m.our_players), sn.roles(m.theirs, m.their_players)
    # A pick can also take something away from the other side, until their laner is locked in.
    clues["wanted"] = np.log(sn.pool(m.their_players[r], r, m.open) + 0.002) * empty_roles(theirs)[r]
    clues["targeted"] = sn.targeted(m.us, m.our_players[r])
    synergy, partner, versus, lane = (np.zeros(sn.n) for _ in range(4))
    for c, p in zip(m.ours, mine):
        p = np.where(np.arange(5) == r, 0.0, p)
        for q, chance in enumerate(p / (p.sum() + 1e-9)):
            if chance > 0:
                pull = chance * sn.drafted_with(r, c, q)
                if r + q == 7:  # bot and support share a lane
                    partner += pull
                else:
                    synergy += pull
    for c, p in zip(m.theirs, theirs):
        for q, chance in enumerate(p):
            pull = chance * sn.drafted_into(r, c, q)
            if q == r:
                lane += pull
            else:
                versus += pull
    clues |= dict(
        synergy=synergy,
        partner=partner,
        versus=versus,
        lane=lane,
        timing=sn.timing[:, phase_of(m.slot)],
        balance=-damage_need(sn, m.ours) * (sn.phys - 0.55) * sn.weight * 100,
    )
    return np.stack([clues[k] for k in WHAT_LIVE], 1)


def forecast_role(sn, w, m: Moment, r):
    """If this role is picked now: the chance of every champion, and how strongly the best of them pull."""
    u, legal = what_live(sn, m, r) @ pick_weights(w, "live", m.game, m.slot), sn.legal(m.our_players[r], r, m.open)
    if not legal.any():
        return np.zeros(sn.n), -50.0
    top = u[legal].max()
    return softmax_masked(u, legal), float(top + np.log(np.exp(u[legal] - top).sum()))


def edge(v, p, c):
    """How far champion `c` stands out on some measure, against the champions that are realistic now."""
    return float(v[c] - v[np.argsort(-p, kind="stable")[: STARS["rivals"]]].mean())


def fit_of(X, w):
    """How much the draft on the board speaks for each champion."""
    at = [WHAT_LIVE.index(k) for k in CONTEXT]
    return (X[:, at] * w[at]).sum(1)


def team_wish(sn, w, m: Moment):
    """Chance that a team ends up with each champion in *this* draft if nobody interferes.

    One minus the chance that every open role passes on it. What a team looks at changes from its first pick to its
    last, so each role's forecast is averaged over the picks the team still has to make.
    """
    is_open = empty_roles(sn.roles(m.ours, m.our_players))
    left = picks_left(m.first, m.slot) or [2]
    miss = np.ones(sn.n)
    for r in range(5):
        if is_open[r] < 0.02:
            continue
        blend = np.zeros(sn.n)
        for phase in sorted(set(left)):
            p, _ = forecast_role(sn, w, m._replace(slot=3 * phase), r)
            blend += left.count(phase) / len(left) * p
        miss *= 1 - is_open[r] * blend
    return 1 - miss


# ---------------------------------------------------------------------------------------------- the rest of a series
def look_ahead(sn: Snapshot, seats, used, first, last, w, draft=None):
    """Play the rest of a series forward in expectation.

    `seats` is ten (player, role) pairs. Each champion carries a chance of still being open; every pick a player is
    likely to make lowers it for everybody else, in both teams, for the rest of the series. Deterministic, so the
    app can redo it on every click. Returns per game: chance open at the start, and each seat's pick chances.

    `draft` describes the game in progress, if there is one: `picked` and `banned` masks, and `empty`, the chance that
    each seat has not picked yet. A pick is then gone for good, while a banned champion only sits this game out.
    """
    a = (~used).astype(float)
    habits = [
        (sn.habit(pid, r), r, ((sn.fill[r] > 0.05) | (sn.habit(pid, r).played > 0)).astype(float)) for pid, r in seats
    ]
    out = []
    for game in range(first, last + 1):
        p = dict(zip(WHAT_PRE, pick_weights(w, "pre", game)))
        start, picks = a.copy(), []
        live = draft if game == first else None
        if live is not None:
            a = np.where(live["picked"], 0.0, a)
        for seat, (h, r, ok) in enumerate(habits):
            can = a if live is None else np.where(live["banned"], 0.0, a)
            left = lambda v: v * can / ((v * can).sum() + 1e-9)
            # Each share already carries the chance of being open, so compare champions as if each were open.
            whole = np.where(can > 1e-6, 1 / np.maximum(can, 1e-6), 0.0)
            pool = (
                MIX["own"] * left(h.own)
                + MIX["meta"] * left(sn.meta[r])
                + MIX["home"] * left(sn.home[r])
                + MIX["alike"] * left(h.alike)
            )
            u = (
                p["pool"] * np.log(pool * whole + 0.002)
                + p["hot"] * np.log(left(sn.meta_fast[r]) * whole + 0.002)
                + p["contested"] * np.log(sn.contested + 0.02)
                + p["winning"] * h.winning
                + p["abroad"] * sn.abroad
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


# -------------------------------------------------------------------------------------------------------- WHO and BAN
def who_matrix(sn: Snapshot, m: Moment, pull):
    """One row of evidence per role. `pull`: is there something open that this role would love to have right now?"""
    prior = share(sn.slot_role[m.slot] + 0.5)
    mine = sn.book.team_slot_role[m.us].at(sn.day)[m.slot]
    team_prior = (mine + 3 * prior) / (mine.sum() + 3)
    answered = sn.roles(m.theirs, m.their_players).sum(0)
    return np.stack([np.log(prior + 0.01), np.log(team_prior + 0.01), answered, pull], 1)


def ban_matrix(sn: Snapshot, w, m: Moment, before):
    """Why a team would remove each champion.

    The first three bans are made blind: they answer the last game, the meta and the players. The last two are read off the
    board: what the other team would pick next, in the roles it still has to fill. So the two get weights of their own, and
    a team's habits are counted separately for each.
    """
    late = m.slot >= 6
    theirs = m.flip()
    their_pick, my_pick = team_wish(sn, w, theirs), team_wish(sn, w, m)
    is_open = empty_roles(sn.roles(m.theirs, m.their_players))
    habits = [sn.habit(p, r) for r, p in enumerate(m.their_players)]
    of_open = lambda values: np.max([v * chance for v, chance in zip(values, is_open)], 0)
    used_to = sn.book.team_ban[late][m.us].at(sn.day)
    aimed, games = sn.aimed_at(m.them, late)
    rate = sn.late_ban if late else sn.early_ban
    clues = dict(
        their_pick=np.log(their_pick + 0.0003),
        their_roles=(sn.fill_share * is_open[:, None]).sum(0),
        their_comfort=np.log(of_open([h.own for h in habits]) + 0.01),
        their_winning=of_open([h.winning for h in habits]),
        aimed=np.log((aimed + 4 * rate) / (games + 4) + 0.01),
        ban_repeat=before.astype(float),
        ban_meta=np.log(sn.world_ban + 0.01),
        ban_habit=np.log(renorm(used_to, m.open) * (used_to.sum() / (used_to.sum() + 10)) + 0.003),
        contested=np.log(sn.contested + 0.02),
        abroad=sn.abroad,
        own_pick=np.log(my_pick + 0.003),
    )
    return np.stack([clues[k] for k in BAN], 1), m.open & (sn.contested + their_pick > 0.0005)


# --------------------------------------------------------------------------------------------------------------- fitting
def fit_choice(X, mask, y, l2=3.0, iters=300, toward=None):
    """Maximum-likelihood softmax choice model by L-BFGS. X: (N, C, F), mask: (N, C), y: (N,).

    `toward` pulls the weights to an earlier fit instead of to zero, so a small slice of the data borrows from the whole.
    """
    from scipy.optimize import minimize

    sd = X[mask].std(0)
    silent = sd < 1e-4  # a clue that never varies here says nothing, and scaling it up would drown the others
    sd = np.where(silent, 1.0, sd)
    Z = (X / sd).astype(np.float32)
    Z[:, :, silent] = 0.0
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
