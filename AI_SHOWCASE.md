# How AI helped build Undercut

Undercut was built by one person who plays League, directing AI agents. This page says who did what, what went wrong, and what we would do again.

## Who did what

| | |
| --- | --- |
| **Alp** | Chose the problem and the idea, supplied League knowledge and hypotheses, judged every version, and turned things down |
| **Claude** (chat, with a Linux workspace) | Read the data, built and tested the model, wrote the code outside the JetBrains part, checked results against outside sources |
| **PyCharm with JetBrains Air and Junie** | _To be written after the work is done. See the checklist at the end._ |

## The loop that worked: argue, measure, change the product

Alp's opinions were written down as questions before anyone looked at the numbers. Five times, what he said changed the product:

1. **"Jungle runs out of champions first."** Nearly. Jungle and support drain together, 66% of their usual pool by Game 5, and top drains slowest, 58%. No role is safe, so "What's left" shows all five side by side.
2. **"Synergy and AP/AD matter more than the meta."** Right. Popular champions showed no link to winning. Champions that fit the draft did. Two of the three stars are now for fit.
3. **"Counterpicks don't matter much, but sometimes they are the X factor."** The first half held. The second half did not show up in 433 lane matchups. The app offers answers to a pick, but gives no star for them.
4. **"This is confusing, too much text."** The first interface explained everything in sentences. It was thrown away and rebuilt around portraits, a map and stars.
5. **"Why are you making me select? Look it up."** The agent had labelled by hand which champions engage, tank or poke, and asked Alp to check its list. He refused: neither of them should be the source. The labels now come from Riot's own classes and from damage measured in pro games, and several guesses turned out wrong. Tested, the better facts did not improve the forecasts, and the methodology says so.

## Two mistakes worth sharing

**The champion nobody could see.** Replaying a real Cloud9 draft, the agent noticed that its own forecast did not have the first pick in its top five. LYON usually banned that champion against Cloud9, so it hardly appeared in the players' records. The fix was to read the bans themselves. It was tested by walking forward through time before it was allowed in, and it lifted the top-five rate for first bans in 2026 from 59.4% to 61.5%.

**Zero is not the same as unknown.** One star was missing on one page. Looking for it turned up something worse: the app said a Cloud9 player had "0 left", as if he had run out of champions, when it had only seen him in two games. Across 44 match-ups, one line-up spot in nine had too little history for that number to mean anything. For those the app now says "2 games seen" and shows what it expects instead. All tests had been green the whole time, so each of these cases now has a test of its own.

## Rules that kept the agents honest

- Learn on 2025, judge on 2026. Report what failed. The accuracy page in the app lists beliefs that turned out wrong.
- Two engines, one truth: a test compares the TypeScript the coach uses with the Python that was tested, to six decimals.
- A commit guard blocks licensed data from ever reaching Git (`scripts/guard.py`).
- Outside checks: 210 player, role and champion entries compared with gol.gg.
- `AGENTS.md` carries these rules, so every agent that opens the project starts with them.

## JetBrains tools

_Alp: replace this section with what you really did. Keep it specific, with a screenshot or two._

- [x] The project opens in PyCharm with three shared run configurations: set up, open the app, run all tests
- [ ] Which version, and how Air and Junie were set up
- [ ] The feature built there: `docs/specs/scrim-picks.md`, from failing tests to merged
- [ ] What the agent got wrong and how you caught it (tests, inspections, debugger)
- [ ] Anything the IDE found that nobody had seen
