# Scrim picks: review notes

- Fixed the reviewed parser, future-date grammar, dialog naming, button placement, dot legend, and practiced-pick cutoff issues.
- Added separate regression coverage for empty-date rows, reported words, future-date copy, dialog naming, and practiced picks.
- IDE inspections found no issues in the changed engine, dialog, or page logic.
- The `#proof` warning is the app's hash-based route; `App` handles it as a page switch, so it needs no element target.
- CSS warnings for `--there` and `--games` are dynamic properties supplied inline by `Champ` and `Series`.
- Font warnings are false positives: `--display` resolves to a stack ending in the generic `serif` family.
- The duplicated-code warning in `tests/scrims.test.ts` is expected; the spec requires copying its acceptance tests.
- Left existing tests and all data files untouched; added review tests in a new file.
- The IDE configuration `3 Run all tests` failed to start; `npm run check` and `npm test` both passed with 75 tests.
- Unsure why the IDE runner could not start; direct TypeScript and Vitest checks succeeded.
- Browser-level backdrop and Escape interaction was not manually exercised; the dialog now has no backdrop-close handler.

*From the review:* `3 Run all tests` did start. Its output goes to PyCharm's terminal, where Junie cannot see it: 9 files, 75 tests, all passed. The review moved the dot's explanation onto the button, because the longer legend pushed the filters into a second row.
