# Undercut

**Know what's left in Fearless Draft.**

In a Hard Fearless series, every champion that gets picked is gone for both teams until the series ends. By Game 5 forty are burned, a pick takes 30 seconds, and the scouting sheet printed that morning describes champions nobody can play any more.

Undercut answers one question again after every ban, pick and game: *what is left for each player, what will they take next, and what should we do about it?*

![What's left before Game 3 of Cloud9 v LYON: both champion pools face to face, the contested ones in the middle](docs/images/left.jpg)

Built for [Sky's The Limit 2026](https://cloud9.devpost.com/), category 2: Macro Scouting & Draft Management System for League of Legends.

## What it does

- **What's left.** Both teams' champion pools face to face, with the champions both want in the middle. Move ahead to Game 4 or Game 5 and the ones that will probably be gone fade out. One tap shows only the champions that have been winning.
- **Scout.** Where their jungler and support spend the first 14 minutes, on the map. The few habits that still stand out after ruling out luck. What they ban first, and what they ban last. And both line-ups head to head, ranked against the league.
- **Draft.** A champ-select board that says what they are looking at, what they take if you leave it open and why, and your best picks with up to three stars: he plays it, it fits, it has been winning. A flex pick? Tap the name under it to say who really plays it, and the advice follows. Replay a real draft, or run a mock draft against a bot that picks like that opponent.
- **Scrim picks.** No feed knows what players practise. The coach does, so he can paste it in: `Loki, Vex, 4`. It counts for that player alone and never leaves the browser. In the real game Cloud9's last pick was Vex, whom Loki had never played in the data. With four practice games she is the second card.
- **Stage sheet.** One printed page with portraits, redone after every game: the ban order with reasons, their likely picks by role, and what you answer with. A camera-safe version shows codes instead of champions.
- **Drill.** A real draft with 20 or more champions gone, 30 seconds on the clock, you against the model.

![Cloud9's last pick in the real Game 3, with four practice games of Vex pasted in: Vex is the second card, two stars, tagged Scrims and Winning](docs/images/scrims.jpg)

| Draft: your best picks, and why | Stage sheet: one page for the coach |
| --- | --- |
| ![The draft board before Cloud9's first pick, with five suggestions and their stars](docs/images/draft.jpg) | ![The printed sheet for Game 3: bans with reasons, likely picks by role, answers](docs/images/sheet.jpg) |

## How good is it?

Learned on 2025, then tested on 4,430 picks and 4,429 bans from 2026 that it had never seen:

| Question, asked before every pick or ban | In its top five |
| --- | --- |
| Which champion does this player take? | **86.0%** |
| Which champion does the team take next, role unknown? | **66.2%** |
| Which champion do they ban? First three / last two | **64.3%** / **54.3%** |

A top five printed before the series drops from 57% in Game 1 to 29% in Game 5. The live one goes from 87% to 68%.

Three findings we like most:

- **What wins in the LCK and LPL wins here.** Going by their results alone, the draft with the clearly stronger champions wins 5.0 points more often than the teams' ratings promise. With every league it is 6.6. Following what is merely *popular* there made the forecasts worse.
- **Popularity does not win.** Of the four voices behind a pick, strength and fit are linked to winning. Popularity and comfort are not. That is what the stars are made of.
- **The last two bans are a different decision.** Hide the draft and the first three bans are as easy to forecast as before. The last two are not: they close down the next pick. Undercut learns the two apart.

How all this was measured, what failed and what it cannot see is in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Run it

You need Node 22 or newer, Python 3.12 or newer, and your own clone of the [hackathon data](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter) next to this folder. The data is licensed for the hackathon only, so it is not in this repository, and neither is anything built from it.

For the forecasts described above you also need the matches of the other leagues: download the 2025 and 2026 files from [Oracle's Elixir](https://oracleselixir.com/tools/downloads) (free of charge) into `data/outside/`. Without them everything still runs, on the GRID matches alone.

```bash
make setup       # packages, and a commit guard that keeps the data out of Git
make data        # rebuild everything from the raw feeds, about 15 minutes
make portraits   # optional: store champion portraits and the map with the site
make dev         # http://localhost:5173
make test        # guard, lint, types, tests, and Python against TypeScript
```

In PyCharm, WebStorm or any other JetBrains IDE the everyday steps are ready-made run configurations: *1 Set up*, *2 Open the app*, *3 Run all tests* and *4 Build the site*.

The finished site is static. The model runs in the browser, there is no server, and nothing a coach does is sent anywhere.

## How it is put together

```
raw feeds ─ pipeline/ (Python) ─ small files ─ web/src/engine/ (TypeScript) ─ web/src/pages/ (React)
            learns and tests                   same arithmetic, checked        what a coach sees
                                               to six decimals
```

- `pipeline/forecast.py` holds the model; `backtest.py` tests it; `reasons.py` shows what it leans on; `beliefs.py` tests things people say about drafting; `tried.py` tests ideas that sounded right.
- `web/src/engine/` is the same model in the browser, plus the series look-ahead, pick advice and scouting. `tests/parity.test.ts` fails if the two ever disagree.
- `AGENTS.md` has the rules for coding agents working here, `docs/specs/` the orders for the feature Junie built in PyCharm, and [AI_SHOWCASE.md](AI_SHOWCASE.md) how it all went.

## Credits and disclosures

- Match data: [GRID](https://grid.gg), under the hackathon licence. It has no LPL, no international events, no LCK in 2026 and no LEC after June 2026.
- Matches from every other league: [Oracle's Elixir](https://oracleselixir.com) by Tim Sevenhuysen, free of charge, partly courtesy of Leaguepedia (CC BY-SA 3.0). They only teach Undercut about champions. No player or team from them is stored, and they are never combined with the hackathon data to say anything about a person.
- Champion facts (`pipeline/champions.csv`): classes are Riot's own, as listed on the [League of Legends Wiki](https://wiki.leagueoflegends.com/en-us/List_of_champions/Ratings). Physical and magic damage is what each champion really dealt in the pro games of 2025, from [Games of Legends](https://gol.gg).
- Champion portraits and the map come from Riot's Data Dragon. Fonts: Archivo and Marcellus, both under the SIL Open Font License.
- Our reading of the GRID feeds was checked against Oracle's Elixir: champion, seat and role agree in 17,310 of 17,310 cases, the winner in all 1,731 games.
- How AI and JetBrains tools were used: [AI_SHOWCASE.md](AI_SHOWCASE.md).

Not endorsed by Cloud9, JetBrains, GRID, Oracle's Elixir or Riot Games. Undercut isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Code: [MIT](LICENSE).
