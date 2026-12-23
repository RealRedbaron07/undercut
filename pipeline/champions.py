"""How much of a champion's damage is physical, in the build pros normally play.

This is the one piece of outside knowledge in the project: the feed reports total damage without saying what kind.
The labels are made by hand. Three broad levels are enough, because they are only ever averaged over a whole team.
"""

MAGIC = """
Ahri, Akali, Alistar, Amumu, Anivia, Annie, Aurelion Sol, Aurora, Azir, Bard, Blitzcrank, Brand, Braum,
Cassiopeia, Cho'Gath, Diana, Ekko, Elise, Evelynn, Fiddlesticks, Fizz, Galio, Gragas, Gwen, Heimerdinger,
Hwei, Ivern, Janna, Karma, Karthus, Kassadin, Kennen, LeBlanc, Leona, Lillia, Lissandra, Locke, Lulu, Lux,
Malphite, Malzahar, Maokai, Mel, Milio, Mordekaiser, Morgana, Nami, Nautilus, Neeko, Nidalee, Nunu & Willump,
Orianna, Rakan, Rell, Renata Glasc, Rumble, Ryze, Seraphine, Singed, Sona, Soraka, Swain, Sylas, Syndra, Tahm
Kench, Taliyah, Taric, Teemo, Thresh, Twisted Fate, Veigar, Vel'Koz, Vex, Viktor, Vladimir, Xerath, Yuumi,
Zac, Ziggs, Zilean, Zoe, Zyra
"""

MIXED = """
Corki, Dr. Mundo, Ezreal, Jax, Kai'Sa, Katarina, Kayle, Kog'Maw, Ornn, Sejuani, Shen, Shyvana, Skarner, Udyr,
Varus, Volibear, Warwick, Yone, Yorick
"""


def _names(text: str) -> set[str]:
    return {name.strip() for name in text.replace("\n", " ").split(",") if name.strip()}


MAGIC_SET, MIXED_SET = _names(MAGIC), _names(MIXED)


def physical_share(name: str) -> float:
    if name in MAGIC_SET:
        return 0.08
    if name in MIXED_SET:
        return 0.60
    return 0.92
