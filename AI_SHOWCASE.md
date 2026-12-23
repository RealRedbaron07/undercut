# How AI helped build Undercut

Undercut was built by one person who plays League, directing AI agents. This page says who did what, what went wrong, and what we would do again.

## Who did what

| | |
| --- | --- |
| **Alp** | Chose the problem and the idea, supplied League knowledge and hypotheses, judged every version, and turned things down |
| **Claude** (chat, with a Linux workspace) | Read the data, built and tested the model, wrote the code outside the JetBrains part, checked results against outside sources |
| **PyCharm with JetBrains Air and Junie** | _To be written after the work is done. See the checklist at the end._ |

## The loop that worked: argue, measure, change the product

Alp's opinions were written down as questions before anyone looked at the numbers. Then the agent tested them on matches the model had never seen, and reported the answer whether it was welcome or not. His words are shortened here.

| Alp said | The numbers said | What changed |
| --- | --- | --- |
| "Jungle runs out of champions first." | Nearly. By Game 5 jungle and support have both lost 64% of their usual pool, top the least with 56% | No role is safe, so "What's left" shows all five side by side |
| "Synergy and AP/AD matter more than the meta." | Yes, for what pros pick. Hide synergy and the forecast loses four times as much as when you hide popularity | Fit became a star. Popularity never gets one |
| "LCK and LPL players are far better. Even one player skews a champion's win rate, but they also show its limit." | Three claims, three tests. Their *results* are a clear signal of what wins. Following their *popularity* makes forecasts worse. Counting one player's repeats for less makes them better | 19,380 matches from other leagues went in, and "it has been winning" became the third star |
| "The first three bans are made blind. The last two close down counterpicks." | Hide the draft: the first three are as easy to forecast as before (64%), the last two fall from 54% to 45% | Two separate ban models, and late bans that say "With Varus" or "Into Leona" |
| "Could this rate players?" | Six ratings tried, each on two halves of a player's games. Three agree with themselves, three are luck | Head to head on Scout shows the three. The others are listed as luck |
| "Counterpicks matter less, but sometimes they are the X factor." | The first half held. The second did not show up in 433 lane matchups | The app answers a pick with what our player really plays, and gives no star for a counter |
| "Win rates should know which meta they come from." | Nine ways to read a champion's record. By patch, by lane or by region, none beat the plain one | Nothing, and the methodology says why |
| "Some champions go to several lanes, with a win rate of their own in each." | One in four regular champions has a real second lane. But the more a win rate listens to one lane, the worse it forecasts, and flex picks as such don't win more | Lanes decide who can play what. A coach can now say where a flex pick goes |
| "This is confusing, too much text." | | The first interface was thrown away and rebuilt around portraits, a map and stars |
| "Why are you making me select? Look it up." | The agent had labelled by hand which champions engage, tank or poke. Several guesses were wrong | Labels now come from Riot's classes and from damage measured in pro games |

The biggest jump came out of the third row. Before it, Undercut named the exact pick for a role 38% of the time. After it, 44%.

## Mistakes worth sharing

**The champion nobody could see.** Replaying a real Cloud9 draft, the agent noticed that its own forecast did not have the first pick in its top five. LYON usually banned that champion against Cloud9, so it hardly appeared in the players' records. The fix was to read the bans themselves, tested by walking forward through time before it was allowed in.

**Zero is not the same as unknown.** The app said a Cloud9 player had "0 left", as if he had run out of champions, when it had only seen him in two games. Across 44 match-ups, one line-up spot in nine had too little history for that number to mean anything. For those the app now says "2 games seen" and shows what it expects instead.

**100% is a bug.** A rebuilt ban model came back with every single forecast right. One clue never varied in that phase of the draft. It broke the fit, all champions ended up with the same score, and ties were counted in our favour. Clues that never vary are now switched off, and ties count against us.

**More data broke a sensible rule.** The app only recommends champions that have been "seen often enough". With 19,380 more matches almost everything had been, and the printed sheet told a top laner to answer with a champion he has never played on stage. All tests were green. The agent found it by looking at the page. Answers now come from the player's own pool.

**A test that cannot fail.** The agent wrote two tests for that fix, and both passed. Then it ran them against the old, broken code, and both passed there too. They were rewritten until the old code failed them. The test that compares the two engines got the same treatment: three deliberate mistakes, and each one turned it red.

## Rules that kept the agents honest

- Learn on 2025, judge on 2026. Report what failed. The page "Can you trust it?" in the app lists beliefs that turned out wrong.
- No peeking: `no_future.py` deletes everything later than a match and checks that the forecast does not move by a digit.
- Two engines, one truth: a test compares the TypeScript the coach uses with the Python that was tested, to six decimals.
- Two sources, one truth: every game was found again in a second source, and 17,310 of 17,310 champion, seat and role entries match.
- A commit guard blocks licensed data from ever reaching Git (`scripts/guard.py`).
- `AGENTS.md` carries these rules, so every agent that opens the project starts with them.

## JetBrains tools

_Alp: replace this section with what you really did. Keep it specific, with a screenshot or two._

- [x] The project opens in PyCharm with four shared run configurations: set up, open the app, run all tests, build the site
- [ ] Which version, and how Air and Junie were set up
- [ ] The feature built there: `docs/specs/scrim-picks.md`, from failing tests to merged
- [ ] What the agent got wrong and how you caught it (tests, inspections, debugger)
- [ ] Anything the IDE found that nobody had seen
