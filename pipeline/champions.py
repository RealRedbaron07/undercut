"""What we know about each champion before the first match: Riot's classes, and what kind of damage it does.

The GRID feed reports total damage without saying what kind, so this is outside knowledge. It lives in champions.csv and
nothing in it is our opinion:

- class, second_class: Riot Games' own champion classes, as listed on the League of Legends Wiki
  (wiki.leagueoflegends.com/en-us/List_of_champions/Ratings, read on 23 December 2026).
- physical, magic, true: percent of the damage that champion dealt in the pro games of 2025, and picks: how many games
  that is, from Games of Legends (gol.gg, read on 23 December 2026). 2025 only, so the 2026 test stays a test.
- adaptive: Riot's damage type for the champion. Used when a champion was hardly played in 2025.
"""

from __future__ import annotations

from functools import cache
from pathlib import Path

import numpy as np
import pandas as pd

ENOUGH = 20  # games after which the measurement counts more than the champion's damage type


@cache
def table() -> pd.DataFrame:
    t = pd.read_csv(Path(__file__).with_name("champions.csv")).set_index("champion")
    # Armour and magic resistance are what a balanced draft is about, and true damage ignores both.
    measured = t.physical / (t.physical + t.magic)
    typical = t.adaptive.map(
        {k: np.average(measured[g.index].fillna(0.5), weights=g.picks) for k, g in t.groupby("adaptive")}
    )
    # Rounded here, not on export, so that Python and the browser work with the very same number.
    t["phys"] = ((measured.fillna(0) * t.picks + typical * ENOUGH) / (t.picks + ENOUGH)).round(3)
    return t


def everyone() -> list[str]:
    return list(table().index)


def physical_share(name: str) -> float:
    """How much of a champion's physical and magic damage is physical."""
    return float(table().phys.get(name, 0.5))


def classes(name: str) -> list[str]:
    row = table().loc[name] if name in table().index else {}
    return [row[k] for k in ("class", "second_class") if isinstance(row.get(k), str)]
