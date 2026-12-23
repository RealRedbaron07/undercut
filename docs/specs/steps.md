# Scrim picks, in three steps

For Junie. Read `AGENTS.md` and `docs/specs/scrim-picks.md` first. Do one step, stop, and say in a few lines what you changed. Do not commit: a person reads the changes first.

In every step, leave these alone: the `pipeline` folder, the tests that already exist, and every data file.

## Step 1: the engine

1. Copy `docs/specs/scrim-picks.test.ts` to `web/tests/scrims.test.ts`. It fails now. That is the point.
2. Write `web/src/engine/scrims.ts`, and change `book.ts`, `forecast.ts`, `advice.ts` and `explain.ts` in the same folder as the spec says.
3. Work until `npm test` passes in the `web` folder, old tests included. Do not edit a test to make it pass.

No buttons or dialogs yet.

## Step 2: the interface

1. Build what a coach sees, from the same spec: the button and the dialog on "What's left", saving, the dot on practised champions, and the "Scrims" tag on pick cards where it now says "Never on stage".
2. Match the look of the existing pages. Use the colour tokens in `web/src/styles/base.css`, and keep text short.
3. `npm run check` must be clean in the `web` folder.

## Step 3: check your own work with the IDE

1. Run PyCharm's inspections on every file you changed, and the run configuration "3 Run all tests".
2. Fix what is really wrong.
3. Write `docs/junie-notes.md`, at most 20 lines: what the inspections found, what you fixed, and what you left alone and why.
