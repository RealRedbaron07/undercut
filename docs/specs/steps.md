# Scrim picks, in three steps

For Junie. When you are handed this file, do the first step that does not say **Done**, all of it, and stop there. Read `AGENTS.md` and `docs/specs/scrim-picks.md` first. At the end, say in a few lines what you changed and what you are not sure about. Do not commit and do not mark a step as done: that comes after the review.

In every step, leave these alone: the `pipeline` folder, the tests that already exist, and every data file.

## Step 1: the engine

**Done**, and reviewed.

1. Copy `docs/specs/scrim-picks.test.ts` to `web/tests/scrims.test.ts`. It fails now. That is the point.
2. Write `web/src/engine/scrims.ts`, and change `book.ts`, `forecast.ts`, `advice.ts` and `explain.ts` in the same folder as the spec says.
3. Work until `npm test` passes in the `web` folder, old tests included. Do not edit a test to make it pass.

No buttons or dialogs yet.

## Step 2: the interface

**Done**, and reviewed.

### First, from the review of step 1

The engine is right. The reader stumbles over things coaches really paste. Put these cases in a new file, `web/tests/scrims-paste.test.ts`, see them fail, then fix `scrims.ts`.

| Line | Now | Should be |
| --- | --- | --- |
| `01.10.2026, Loki, Vex` and `10/1/2026, Loki, Vex, 2` | "columns" | "date". Do not guess which number is the month |
| `2026-10-01, Loki` | "player" | "columns" |
| `Loki, Vex,` and `2026-10-01, Loki, Vex,` | "columns" | one game. An empty cell is a missing one |
| `Loki, yi` and `Loki, ww` | guesses Vi, knows nothing | Master Yi and Warwick |
| `Loki, Vex, 2026` and `Loki, Vex, 2.5` | 2,026 games | "columns". Games is a whole number from 1 to 99 |

### Then what the coach sees

1. **Button.** On "What's left", in the row with "Look ahead": **Add scrim picks**. Once something is saved it says **Scrim picks** and how many champions count right now.
2. **Dialog.** A real `<dialog>`, opened the way `web/src/ui/EvidenceSheet.tsx` does it. One text box with a label, and the three lines from the spec as its placeholder. **Save** and **Clear**. Escape closes it without saving.
3. **While typing**, under the box: how many lines were understood, then every line that was not, with a reason a coach understands. `Line 3: no champion called "Rize". Ryze?` · `Line 4: no player called "Lokki" in these two teams` · `Line 5: write the date as 2026-10-01` · `Line 6: write player, champion, games`. If lines are dated after the match on screen, say how many, and that they do not count yet.
4. **Saving.** Keep the text he typed, not what you read out of it, in `localStorage` under `undercut-scrims`. Read it again when the match changes, because the line-ups change too. A good line for a player who is not on screen is not lost, it waits.
5. **The dot.** On "What's left" a champion the player has practised gets a small dot, with the number of scrim games in its title. Practised champions are always among the five that are shown, the way the starred one is.
6. **The tag.** A pick card says **Scrims** instead of "Never on stage", once, not twice. The "Into" list on Draft says it too, where it now says "never on stage".
7. `web/src/engine/drill.ts` replays old drafts. No scrims there.

Match the look of the existing pages: colour tokens from `web/src/styles/base.css`, short text, nothing new to learn. `npm run check` must be clean in the `web` folder.

## Step 3: check your own work with the IDE

**Done**, and reviewed.

### First, from the review of step 2

The review used it in a real browser. The feature is right: Cloud9's real last pick in that Game 3 was Vex, Loki had not shown her on stage before, and with `Loki, Vex, 4` she is on the cards. These things are not right yet. Where a test can catch it, write the test first.

| Where | Now | Should be |
| --- | --- | --- |
| Selecting text in the box and letting the mouse go outside the dialog | It closes and the text is gone | Only Escape, Save and Clear close it |
| The button | At 1600 px the filters no longer fit beside the title, and the whole page slides down | On the line "A picked champion is gone for both teams…", at the right end, as a `quiet` button. Nothing below it moves. In Game 1 that line holds only the button |
| The dot | Easy to miss, and nobody says what it means | A little bigger, and explained once, next to the star's legend: a dot and "practised in scrims". Only when there is something to explain |
| "1 line is dated after this match and do not count yet" | | "… and does not count yet". With more lines, "do" is right |
| `,Loki,Vex` and `,Loki,Vex,2`, a sheet with an empty date cell | "columns" | No date, so yesterday. A line with nothing but commas is an empty line |
| Quoting the word that was wrong | The dialog cuts the line up a second time | `parseScrims` hands the word over in `Problem`, so the two can never disagree |
| `pickList` in `advice.ts` | Looks at the 14 likeliest champions. With `Loki, Vex` once, Vex is the best pick for his role and still not on a card | A champion our player has practised, for a role that is still open, is always looked at. Without scrims nothing changes |
| A screen reader | Hears a dialog without a name | The heading names it |

### Then the IDE

1. Run PyCharm's inspections on every file you changed in steps 1 to 3, and the run configuration "3 Run all tests".
2. Fix what is really wrong.
3. Write `docs/junie-notes.md`, at most 20 lines: what the inspections found, what you fixed, and what you left alone and why.
