# Scrim picks

**Goal.** Undercut only knows what players have shown on stage. A coach also knows what they have been practising. Let the coach paste that from a spreadsheet, so "What's left" and "Your best picks" use it. It never leaves the browser.

## What the coach sees

1. On **What's left**, next to the filters, a button: **Add scrim picks**.
2. It opens a dialog with one text box, **Save** and **Clear**. One line per champion, copied from any spreadsheet:

   ```
   2026-10-01, Loki, Vex
   2026-10-01, Blaber, j4, 3
   Vulcan, Bard
   ```

   Date (optional, `YYYY-MM-DD`; without one it means yesterday), player, champion, number of games (optional, 1). Commas, tabs and semicolons all work. A header line is fine.
3. While typing, the dialog shows how many lines it understood, and each line it could not read with the reason, for example: `Line 3: no champion called "Rize". Ryze?`
4. A champion a player has practised shows in his pool with a small dot. If he has never shown it on stage, the pick card says **Scrims** where it now says **Never on stage**.

## Rules

- A scrim game counts as half a stage game (`SCRIM_WEIGHT = 0.5`), and fades with time like one (`half_life.own` and `half_life.slow` in `model.json`, read as `HL` in `book.ts`).
- It counts for the player who did it and for nobody else: no meta, no pairs, no results (`winning` stays as it is), no other player's habits.
- `played` keeps meaning stage games. Scrims get a field of their own, `scrims`.
- Nothing after the chosen moment is ever read. Someone replaying October must not see December's scrims.
- The picks are stored in `localStorage` under `undercut-scrims`, wrapped in try/catch like the rest of the app does. They are never sent anywhere.
- Without scrims, every number in the app stays exactly as it is. The parity tests must stay green.

## Interface

```ts
// web/src/engine/scrims.ts
export const SCRIM_WEIGHT = 0.5;

export interface ScrimPick {
  pid: string;
  role: Role;
  champ: number;
  /** UTC midnight, in milliseconds. */
  date: number;
  games: number;
}

export interface Problem {
  /** Counted from 1, as a person would. */
  line: number;
  text: string;
  why: "columns" | "date" | "player" | "champion";
  /** The closest champion name, if one is close. */
  guess?: string;
}

/** Players are looked up in the two line-ups on screen. */
export function parseScrims(text: string, log: Log, teams: Team[], now: number): { picks: ScrimPick[]; problems: Problem[] };
```

`Book` takes the picks as an optional last argument: `new Book(log, now, leagueId, history, scrims)`. `Forecaster.habit()` returns them as `scrims` and counts them in `own`.

Champion names: ignore case, spaces and punctuation; accept a clear beginning of at least three letters ("cassi"); know the short names people really use (j4, mf, tf, lb, tk, gp, asol, cass and more). "Kar" could be Karma or Karthus, so it is a problem, not a guess taken silently.

## Where to work

| File | What |
| --- | --- |
| `web/src/engine/scrims.ts` | new: names, dates, `parseScrims` |
| `web/src/engine/book.ts`, `forecast.ts` | keep practice apart from stage games, add it in `habit()` |
| `web/src/engine/advice.ts`, `explain.ts` | a practised champion is in his pool (`poolOf`) and may be recommended (`proven`); reason "Scrims" (`rate`) |
| `web/src/ui/Scrims.tsx` | new: the dialog |
| `web/src/state.ts`, `web/src/pages/Left.tsx`, `web/src/pages/draft/Advice.tsx`, `web/src/ui/Champ.tsx` | storage, button, tag, dot |

## Done when

- `docs/specs/scrim-picks.test.ts`, copied to `web/tests/scrims.test.ts`, passes, and so does everything else in `npm test`.
- `npm run check` is clean and the IDE's inspections show nothing new.
- By hand: paste `Loki, Vex, 4` for Cloud9 v LYON on Oct 3. Vex appears in Loki's pool with a dot. Clear it and she is gone. Reload and saved picks are still there.
