# Undercut: from raw match feeds to a running app.
#
#   make setup      install the Python and Node packages, switch on the commit guard
#   make data       rebuild every derived file from your own clone of the hackathon data (about 15 minutes)
#   make portraits  store Riot's champion portraits and map with the site (optional, needs the drafts from make data)
#   make test       commit guard, lint, types, unit tests and the Python v TypeScript parity test
#   make dev        open the app on http://localhost:5173
#   make build      write the finished site to web/dist
#
# The hackathon data is licensed and never lives in this repository. Clone it next to this folder, or point
# STL_DATA_DIR at your copy:   make data STL_DATA_DIR=~/somewhere/stl-hackathon-2026-grid-starter

PY ?= python3
STL_DATA_DIR ?= $(abspath ../stl-hackathon-2026-grid-starter)
export STL_DATA_DIR

.PHONY: setup data portraits test guard dev build

setup:
	$(PY) -m pip install . ruff
	npm --prefix web ci
	git config core.hooksPath .githooks

data:
	@test -f "$(STL_DATA_DIR)/lol/series.csv" || { echo "No data at $(STL_DATA_DIR). See 'The data' in README.md."; exit 1; }
	$(PY) pipeline/extract.py    # 745 feeds to small tables
	$(PY) pipeline/roles.py      # who played which role
	$(PY) pipeline/outside.py    # champions from other leagues, if you have the files
	$(PY) pipeline/macro.py      # the first 14 minutes
	$(PY) pipeline/backtest.py   # learn on 2025, score on 2026
	$(PY) pipeline/ceiling.py    # what a black box would have scored
	$(PY) pipeline/reasons.py    # what the forecasts lean on
	$(PY) pipeline/beliefs.py    # draft folklore, tested
	$(PY) pipeline/traits.py     # which player ratings are real
	$(PY) pipeline/export.py     # files for the app
	$(PY) pipeline/paths.py      # jungle and support movement for the map
	$(PY) pipeline/golden.py     # exact answers the TypeScript engine must reproduce

portraits:
	npm --prefix web run portraits

guard:
	$(PY) scripts/guard.py

test: guard
	$(PY) -m ruff check pipeline scripts
	npm --prefix web run check

dev:
	npm --prefix web run dev

build: guard
	npm --prefix web run build
