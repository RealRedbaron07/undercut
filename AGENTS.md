# Undercut: notes for coding agents

Undercut helps a League of Legends coach see which champions are left for each player in a Hard Fearless series, what the opponent picks next, and what to take or ban. Python learns from match feeds; a React app runs the same arithmetic in the browser.

## Rules that matter most

- **Never commit match data.** The GRID data is licensed for this hackathon only. Nothing from it, and nothing built from it, goes into Git: no `data/`, `web/public/data/`, `web/tests/golden.json`, `.jsonl`, `.zst`, `.parquet`, `.pkl` or `.bin`. `scripts/guard.py` checks this before every commit. Do not work around it, and never use `git add -A` without looking at `git status`.
- **Other leagues teach about champions, never about people.** `pipeline/outside.py` drops every player and team name before it saves anything. The licence forbids combining the hackathon data with other data to profile anyone, so player ratings use the hackathon data alone.
- **The two engines must agree.** `pipeline/forecast.py` is what was tested; `web/src/engine/forecast.ts` is what people use. Change both, then run `make data` and `npm test`: the parity test compares them to six decimals.
- **Learn on 2025, judge on 2026.** Pick between ideas by walking forward through 2025. Look at 2026 once, at the end. Report what failed too.
- **Say only what was measured.** Text in the app is short, in the words coaches use, and every number says what it counts.

## Where things are

- `pipeline/`: `extract` → `roles` → `outside` → `macro` → `backtest` → `ceiling` → `reasons` → `beliefs` → `traits` → `export` → `paths` → `golden` (`make data` runs them in order). `tried.py` and `no_future.py` are run by hand
- `web/src/engine/`: the model, the series, advice and scouting. No React in here.
- `web/src/pages/`: What's left, Scout, Draft, Stage sheet, Drill, and the accuracy page
- `web/src/styles/`: one file per page; colours are tokens in `base.css`
- Paths start at the root of the repository, also when your shell stands in `web`. There is no `web/web`

## Commands

`make setup`, `make data`, `make test`, `make dev`, `make build`. In `web/`: `npm run dev`, `npm test`, `npm run check`, `npm run format`, `npm run portraits`. `python pipeline/no_future.py` proves that no forecast has seen later games.

## Style

TypeScript is strict, formatted by Prettier (120 columns). Python is formatted and linted by ruff. Prefer small pure functions with one-line comments that explain why.
