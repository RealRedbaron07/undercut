"""Refuse to commit licensed files: the match data, anything built from it, and Riot's pictures.

The hackathon data may be used to build and show this project, never to be republished, and Git history keeps every
file forever. So this runs before each commit (.githooks/pre-commit), in `make test` and in CI. It looks at what Git
would store, not at what happens to be on disk.
"""

from __future__ import annotations

import subprocess
import sys
from fnmatch import fnmatch
from pathlib import PurePosixPath

ROOT = subprocess.run(
    ["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True
).stdout.strip()

# Raw feeds, tables made from them, and the two files the app builds from them.
BANNED = [
    "*.zst",
    "*.jsonl",
    "*.ndjson",
    "*.parquet",
    "*.feather",
    "*.arrow",
    "*.sqlite*",
    "*.duckdb",
    "*.db",
    "*.pkl",
    "*.bin",
    "*series.csv",
    "stl-hackathon-*",
    "*/stl-hackathon-*",
    "data/*",
    "web/public/data/*",
    "web/public/img/*",
    "web/tests/golden.json",
    "web/dist/*",
]
# Anything tabular and big is suspicious, whatever it is called.
TABULAR = {".json", ".csv", ".tsv", ".txt", ".xml"}
BIGGEST_TABLE = 40_000
ALLOWED = {"web/package-lock.json"}


def git(*args: str) -> str:
    return subprocess.run(["git", "-C", ROOT, *args], capture_output=True, text=True, check=True).stdout


def main() -> int:
    problems = []
    for row in git("ls-files", "--stage", "-z").split("\0"):
        if not row:
            continue
        (_, blob, _), path = row.split("\t")[0].split(), row.split("\t", 1)[1]
        if any(fnmatch(path, pattern) for pattern in BANNED):
            problems.append(f"{path}: licensed, or built from licensed data")
        elif path not in ALLOWED and PurePosixPath(path).suffix.lower() in TABULAR:
            size = int(git("cat-file", "-s", blob))
            if size > BIGGEST_TABLE:
                problems.append(f"{path}: a {size / 1000:.0f} KB table, which looks like data")
    if problems:
        print("Stopped: these files must not be in the repository.\n  " + "\n  ".join(problems))
        print("Unstage them with `git restore --staged <file>` and add them to .gitignore.")
        return 1
    print("No licensed data in the repository.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
