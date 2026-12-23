"""Stream every League of Legends GRID feed once and keep only what a draft room needs.

Input : a local clone of cloud9esports/stl-hackathon-2026-grid-starter (never committed here).
Output: small Parquet tables in data/derived/ (git-ignored, they still contain GRID data).

    STL_DATA_DIR=../stl-hackathon-2026-grid-starter python pipeline/extract.py
"""

from __future__ import annotations

import csv
import io
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import orjson
import pandas as pd
import zstandard

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("STL_DATA_DIR", ROOT.parent / "stl-hackathon-2026-grid-starter"))
OUT = ROOT / "data" / "derived"

LANING_END = 14 * 60  # seconds; plates fall at 14:00, which is where "early game" stops
SNAP_EVERY = 10  # keep at most one 10-player position snapshot per 10 s of game clock

NEUTRAL = {
    "Drake": "dragon",
    "VoidGrub": "grubs",
    "RiftHerald": "herald",
    "Baron": "baron",
    "Atakhan": "atakhan",
    "ElderDragon": "elder",
}


def stream(path: Path):
    """Yield one JSON envelope at a time without ever inflating the file on disk."""
    with open(path, "rb") as raw:
        reader = io.BufferedReader(zstandard.ZstdDecompressor().stream_reader(raw), 1 << 20)
        for line in reader:
            yield orjson.loads(line)


def objective_kind(name: str) -> str | None:
    if not name.startswith("slay"):
        return None
    if "ElderDragon" in name:
        return "elder"
    for needle, kind in NEUTRAL.items():
        if needle in name:
            return kind
    return None


def count(items, key, value, field):
    for item in items or []:
        if item.get(key) == value:
            return item.get(field, 0)
    return 0


def parse_series(job):
    row, path = job
    sid = row["series_id"]
    final = None
    session = 0
    sessions = []  # (final state per feed session)
    snaps, kills, objectives = [], [], []
    last_snap: dict[str, float] = {}

    for env in stream(path):
        for ev in env["events"]:
            kind = ev["type"]
            if kind == "grid-started-feed":
                if final is not None:
                    sessions.append((session, final))
                    final = None
                session += 1
                continue
            state = ev.get("seriesState")
            if ev.get("includesFullState") and state:
                final = state
            if not state or not state.get("games"):
                continue
            game = state["games"][0] if not ev.get("includesFullState") else None
            if game is None:
                continue
            clock = (game.get("clock") or {}).get("currentSeconds")
            if clock is None:
                continue
            gid = game["id"]

            if kind == "player-killed-player" and clock <= LANING_END:
                killer = ev["actor"].get("state") or {}
                helpers = [
                    a["playerId"]
                    for a in ((ev["actor"].get("stateDelta") or {}).get("game") or {}).get(
                        "killAssistsReceivedFromPlayer", []
                    )
                ]
                pos = (killer.get("game") or {}).get("position") or {}
                kills.append(
                    (
                        sid,
                        session,
                        gid,
                        clock,
                        ev["actor"]["id"],
                        ev["target"]["id"],
                        ",".join(helpers),
                        pos.get("x"),
                        pos.get("y"),
                    )
                )
            elif kind.startswith(("player-completed-slay", "team-completed-slay")):
                what = objective_kind(kind.split("-completed-", 1)[1])
                if what:
                    actor = ev["actor"].get("state") or {}
                    team = actor.get("teamId") or ev["actor"]["id"]
                    objectives.append((sid, session, gid, clock, what, team))
            elif kind in ("player-destroyed-tower", "team-destroyed-tower"):
                actor = ev["actor"].get("state") or {}
                team = actor.get("teamId") or ev["actor"]["id"]
                objectives.append((sid, session, gid, clock, "tower:" + ev["target"]["id"], team))

            # position snapshots, thinned to one per SNAP_EVERY seconds, plus gold for lane leads
            if clock <= 15 * 60 + 5 and game.get("teams"):
                key = f"{session}:{gid}"
                if clock - last_snap.get(key, -1e9) >= SNAP_EVERY:
                    last_snap[key] = clock
                    for team in game["teams"]:
                        for p in team.get("players", []):
                            pos = p.get("position")
                            if pos:
                                snaps.append(
                                    (
                                        sid,
                                        session,
                                        gid,
                                        clock,
                                        team["id"],
                                        p["id"],
                                        pos["x"],
                                        pos["y"],
                                        p.get("totalMoneyEarned"),
                                    )
                                )
    if final is not None:
        sessions.append((session, final))

    games, drafts, players = [], [], []
    for sess, st in sessions:
        for g in st.get("games", []):
            actions = sorted(g.get("draftActions", []), key=lambda a: a["sequenceNumber"])
            first_pick = next((a["drafter"]["id"] for a in actions if a["type"] == "pick"), None)
            teams = g.get("teams", [])
            winner = next((t["id"] for t in teams if t.get("won")), None)
            games.append(
                dict(
                    series_id=sid,
                    session=sess,
                    game_id=g["id"],
                    game_no=g["sequenceNumber"],
                    event=row["event"],
                    stage=row["stage"],
                    format=st.get("format"),
                    valid=st.get("valid"),
                    scheduled=row["scheduled_start"],
                    started_at=g.get("startedAt"),
                    patch=(g.get("titleVersion") or {}).get("name"),
                    finished=g.get("finished"),
                    seconds=(g.get("clock") or {}).get("currentSeconds"),
                    winner=winner,
                    first_pick=first_pick,
                    n_actions=len(actions),
                )
                | {f"{t.get('side')}_id": t["id"] for t in teams}
                | {f"{t.get('side')}_name": t["name"] for t in teams}
            )
            for a in actions:
                drafts.append(
                    (
                        sid,
                        sess,
                        g["id"],
                        int(a["sequenceNumber"]),
                        a["type"],
                        a["drafter"]["id"],
                        a["draftable"]["name"],
                    )
                )
            for t in teams:
                for slot, p in enumerate(t.get("players", [])):
                    items = [i["name"] for i in (p.get("inventory") or {}).get("items", [])]
                    players.append(
                        dict(
                            series_id=sid,
                            session=sess,
                            game_id=g["id"],
                            team_id=t["id"],
                            team_name=t["name"],
                            side=t.get("side"),
                            won=t.get("won"),
                            slot=slot,
                            player_id=p["id"],
                            player=p["name"],
                            status=p.get("participationStatus"),
                            champion=(p.get("character") or {}).get("name"),
                            kills=p.get("kills"),
                            deaths=p.get("deaths"),
                            assists=p.get("killAssistsGiven"),
                            gold=p.get("totalMoneyEarned"),
                            damage=p.get("damageDealt"),
                            minions=count(p.get("unitKills"), "unitName", "minion", "count"),
                            jungle_cs=count(p.get("unitKills"), "unitName", "neutralMinion", "count"),
                            vision=p.get("visionScore"),
                            items="|".join(items),
                        )
                    )
    return games, drafts, players, snaps, kills, objectives


def main():
    t0 = time.time()
    OUT.mkdir(parents=True, exist_ok=True)
    with open(DATA / "lol" / "series.csv", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    jobs = [(r, DATA / r["file"]) for r in rows]
    parts = [[], [], [], [], [], []]
    with ProcessPoolExecutor(max_workers=os.cpu_count()) as pool:
        for i, result in enumerate(pool.map(parse_series, jobs, chunksize=4), 1):
            for bucket, part in zip(parts, result):
                bucket.extend(part)
            if i % 100 == 0:
                print(f"{i}/{len(jobs)} series, {time.time() - t0:.0f}s", flush=True)
    games, drafts, players, snaps, kills, objectives = parts
    pd.DataFrame(games).to_parquet(OUT / "games.parquet")
    pd.DataFrame(
        drafts, columns=["series_id", "session", "game_id", "seq", "action", "team_id", "champion"]
    ).to_parquet(OUT / "drafts.parquet")
    pd.DataFrame(players).to_parquet(OUT / "players.parquet")
    pd.DataFrame(
        snaps, columns=["series_id", "session", "game_id", "t", "team_id", "player_id", "x", "y", "gold"]
    ).to_parquet(OUT / "snaps.parquet")
    pd.DataFrame(
        kills, columns=["series_id", "session", "game_id", "t", "killer", "victim", "helpers", "x", "y"]
    ).to_parquet(OUT / "kills.parquet")
    pd.DataFrame(objectives, columns=["series_id", "session", "game_id", "t", "what", "team_id"]).to_parquet(
        OUT / "objectives.parquet"
    )
    print(f"{len(games)} games, {len(drafts)} draft actions, {len(snaps)} position samples in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    sys.exit(main())
