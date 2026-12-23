# How AI helped build Undercut

Undercut was built by one person who plays League, directing AI agents. This page says who did what, what went wrong, and what we would do again.

## Who did what

| | |
| --- | --- |
| **Alp** | Chose the problem and the idea, supplied League knowledge and hypotheses, judged every version, turned things down, and used the finished app in the browser himself |
| **Claude** (chat, with a Linux workspace) | Read the data, built and tested the model, wrote the code outside the JetBrains part, checked results against outside sources, wrote Junie's orders and reviewed its work |
| **Junie** (JetBrains Air in PyCharm 2026.3.2) | Built Scrim picks, engine and interface, from a failing test, and checked itself with the IDE's inspections |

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

## JetBrains tools: one agent gives the orders, another builds

Everything above was built without an IDE. One feature was kept back for PyCharm, a whole one with engine, interface, storage and tests: **Scrim picks**.

**Why that one.** In the real Game 3 of Cloud9 v LYON, Cloud9's last pick was Vex. Undercut's own replay says "Didn't see it coming", and it could not have: in the match data, Loki had never played her. No feed knows what players practise. Their coach does. Now he can paste it in. It counts for that player alone, and it never leaves the browser. Without it, Vex is the 35th likeliest pick at that moment. With four practice games she is the second card of five.

**The set-up.** PyCharm 2026.3.2 with JetBrains Air, which comes with it, and Junie as the agent. The repository was ready for both: four shared run configurations, the rules in `AGENTS.md`, a [spec](docs/specs/scrim-picks.md), an [acceptance test](docs/specs/scrim-picks.test.ts) that failed, and the work cut into [three steps](docs/specs/steps.md). Alp signed in to PyCharm and sent the first order himself: *Do step 1 in docs/specs/steps.md*. After that, the order was the file. It says which step is next, and a small project skill (`.agents/skills/next-step`) says how to do one. Claude handed it over by clicking through PyCharm, with Alp's go-ahead.

![PyCharm: Junie reports that its new files are clean under the IDE's inspections, and below it the run configuration "3 Run all tests" shows 75 tests passed](docs/images/junie.jpg)

**How it went**

| Step | What Junie did | What the review found |
| --- | --- | --- |
| **1. Engine**, 5 minutes | Copied the test, watched it fail, and worked until 65 tests were green, the parity test with Python among them. Added on its own that practice in one role does not count in another | The maths was right at the first go. The reader was not ready for people: `01.10.2026` got the wrong message, one comma too many broke a line, "yi" was answered with "Vi?", and a year in the last column meant 2,026 games |
| **2. Interface**, 6 minutes | Turned each finding into a failing test, fixed it, then built the button, the dialog, saving, the dot and the tag. Reading its orders again, it caught a mistake of its own: the starred pick pushed the likeliest champion off the page. Said openly that it had not opened a browser | In a browser: select some text, let go of the mouse outside the dialog, and everything you pasted is gone. The button pushed the page down. Nobody could know what the dot meant. A champion practised once was the best pick for the role and still not on a card |
| **3. Fixes and the IDE**, 10 minutes | Five more tests first, then the fixes. After that PyCharm's inspections on 16 files, through the IDE's own tools, and [notes](docs/junie-notes.md) on what they said | Two touches on the layout |

**The last check was Alp's.** He used the finished feature in the browser himself: added `Loki, Vex, 4`, saved it, and went into the replay of that Game 3. His verdict: "looks all good lowk, wrap it up".

**What PyCharm added.** The inspections found nothing wrong in the new files. What they did flag elsewhere were false alarms, and Junie explained each one instead of "fixing" it: a link that is really a page switch, CSS variables that are set in the code, a test copied on purpose.

**What went wrong**

- Both AI licences that came with the hackathon were refused that evening: "Your license has been blocked". Junie Lite, the free one, worked at the first try and did all of this.
- Three times Junie created files under `web/web/`, because its shell already stood in `web`. It noticed and moved them, once only because the type checker complained. `AGENTS.md` now says where paths start.
- Junie reported that the run configuration *3 Run all tests* "failed to start". It had run, with 75 tests passed, in a terminal tab Junie cannot see. What an agent reports is a claim. Somebody has to look.

**What we would do again**

- Give the agent a test that fails, not a description of what we want.
- One step, one chat, and nobody commits before the review.
- Write findings as a table: what was typed, what happened, what should happen. Ten of the thirteen rows became a failing test before anybody touched the code.
- Let one agent build and another one try to break it. The builder's tests were green each time, and each time there was something to find.

Junie's three commits say `Code-By: Junie Lite`.
