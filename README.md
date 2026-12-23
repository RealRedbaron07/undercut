# Undercut

**Know what's left in Fearless Draft.**

In a Hard Fearless series, every champion that gets picked is gone for both teams until the series ends. By Game 5 forty are burned, a pick takes 30 seconds, and the scouting sheet printed that morning describes champions nobody can play any more.

Undercut answers one question again after every ban, pick and game: *what is left for each player, what will they take next, and what should we do about it?*

Built for [Sky's The Limit 2026](https://cloud9.devpost.com/), category 2: Macro Scouting & Draft Management System for League of Legends.

## What it does

- **What's left.** Both teams' champion pools face to face, with the champions both want in the middle. Move ahead to Game 4 or Game 5 and the ones that will probably be gone fade out.
- **Scout.** Where their jungler and support spend the first 14 minutes, on the map, and the few habits that still stand out after ruling out luck.
- **Draft.** A champ-select board that says what they are looking at, what they take if you leave it open, and your best picks with one to three stars. Replay a real draft, or run a mock draft against a bot that picks like that opponent.
- **Stage sheet.** One printed page with portraits, redone after every game: bans, their likely picks by role, and what you answer with. A camera-safe version shows codes instead of champions.
- **Drill.** A real draft with 20 or more champions gone, 30 seconds on the clock, you against the model.

## How good is it?

Learned on 2025, then tested on 4,520 picks and 4,519 bans from 2026 that it had never seen:

| Question, asked before every pick or ban | In its top five |
| --- | --- |
| Which champion does this player take? | **80.8%** |
| Which champion does the team take next, role unknown? | **59.3%** |
| Which champion do they ban? First bans / second bans | **61.5%** / **51.6%** |

A top five printed before the series drops from 57% in Game 1 to 29% in Game 5. The live one goes from 82% to 68%.

The part we like most: of the three voices behind a pick (what fits the draft, what is popular, what the player is used to), only **fit** is linked to winning. That is why two of the three stars are for fit. How all this was measured, what failed and what it cannot see is in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Run it

You need Node 22 or newer, Python 3.12 or newer, and your own clone of the [hackathon data](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter) next to this folder. The data is licensed for the hackathon only, so it is not in this repository, and neither is anything built from it.

```bash
make setup       # packages, and a commit guard that keeps the data out of Git
make data        # rebuild everything from the raw feeds, about five minutes
make portraits   # optional: store champion portraits and the map with the site
make dev         # http://localhost:5173
make test        # guard, lint, types, tests, and Python against TypeScript
```

In PyCharm, WebStorm or any other JetBrains IDE the everyday steps are ready-made run configurations: *1 Set up*, *2 Open the app* and *3 Run all tests*.

The finished site is static. The model runs in the browser, there is no server, and nothing a coach does is sent anywhere.

## How it is put together

```
raw feeds ─ pipeline/ (Python) ─ small files ─ web/src/engine/ (TypeScript) ─ web/src/pages/ (React)
            learns and tests                   same arithmetic, checked        what a coach sees
                                               to six decimals
```

- `pipeline/forecast.py` holds the model; `backtest.py` tests it; `beliefs.py` tests things people say about drafting.
- `web/src/engine/` is the same model in the browser, plus the series look-ahead, pick advice and scouting. `tests/parity.test.ts` fails if the two ever disagree.
- `AGENTS.md` has the rules for coding agents working here.

## Credits and disclosures

- Match data: [GRID](https://grid.gg), under the hackathon licence. It has no LPL, no international events, no LCK in 2026 and no LEC after June 2026.
- Champion facts (`pipeline/champions.csv`): classes are Riot's own, as listed on the [League of Legends Wiki](https://wiki.leagueoflegends.com/en-us/List_of_champions/Ratings). Physical and magic damage is what each champion really dealt in the pro games of 2025, from [Games of Legends](https://gol.gg).
- Champion portraits and the map come from Riot's Data Dragon. Fonts: Archivo and Marcellus, both under the SIL Open Font License.
- Player, role and champion entries were spot-checked against Games of Legends: 210 of 210 matched in 21 games.
- How AI and JetBrains tools were used: [AI_SHOWCASE.md](AI_SHOWCASE.md).

Not endorsed by Cloud9, JetBrains, GRID or Riot Games. Undercut isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Code: [MIT](LICENSE).
