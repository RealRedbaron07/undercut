# Methodology

What Undercut claims, how each claim was tested, and what it cannot see. Every number here comes out of `make data` and is stored in `web/src/data/backtest.json` and `beliefs.json`.

## 1. The data

745 League of Legends series from the hackathon's GRID feeds, January 2025 to October 2026: LCK, LEC, LTA North and South, and LCS. After dropping games without a complete draft, 1,731 games remain, which makes 34,602 picks and bans.

The feeds do not say who played which role, so `roles.py` works it out from how people play: the jungler has the most camps, the support the fewest minions, the bot laner is the one who lanes next to the support, and the mid laner is closest to the diagonal. The team's usual line-up then corrects the odd misread game. We compared 21 games with gol.gg: all 210 player, role and champion entries matched.

Not in the data: LPL, international events, LCK 2026, LEC after June 2026, scrims and solo queue.

**What we add from outside.** The feeds count damage but not what kind, and say nothing about what a champion is for. Our first labels were our own guesses. They are gone. `pipeline/champions.csv` now holds Riot's own classes and the physical and magic damage each champion really dealt in the pro games of 2025, counted by Games of Legends. The guesses had been wrong in places: Ornn, "half physical" to us, deals two thirds magic damage.

Better facts are not always better forecasts, so both were tested on 2025, learning on the past and judging what came next. Measured damage did as well as the guesses (0.0000 ± 0.0009 in log-loss). Riot's classes and ratings, offered as extra clues, added nothing (−0.0004 ± 0.0010): the model already learns from real drafts what goes together. So the classes only drive the filters in the app.

## 2. The forecast

Three small models, asked in turn at every step of a draft:

| Model | Question |
| --- | --- |
| Who | Which role does the team fill now? |
| What | Which champion does that player take, among those still open? |
| Ban | Which champion does the team remove? |

Each is a conditional logit: every open champion gets a score, the sum of a few named clues, and the scores become chances. The clues for a pick are the player's own recent picks, what is hot and contested in the league, whether it was banned earlier in the series, how well it goes with allies and into enemies, its lane matchup, how early it usually goes, the AP/AD balance, and target bans.

**Target bans** came from a mistake. In the draft we kept replaying, Cloud9 first-picked a champion our model did not have in its top five. LYON had banned it against them in 7 of 12 games, so it hardly existed in anyone's record. A champion that is always banned leaves only one trace: the bans. Walking forward through eight stretches of time, that clue improved pick forecasts in six, changed nothing in one and hurt slightly in one. Overall the gain is small but clear (4.6 standard errors). For the first six bans it is larger (about 7).

**Everything fades.** A player's pick counts half after 45 days, the meta after 14. Nothing after the moment being looked at is ever read, so replaying an old draft cannot leak its result.

**The stage matters.** Weights differ between Games 1 and 2 and Game 3 onward, and between the first three picks, the next three and the last four. Popularity explains the first picks of Game 1. By the last picks of Game 3 it is worth almost nothing, and synergy has taken over.

## 3. The test

The rule: learn on 2025, decide between ideas by walking forward through 2025, and look at 2026 only to report. `no_future.py` checks the rule the hard way: it deletes everything after a series and asks again. The forecasts do not change by a digit.

| 2026, never seen | Top 1 | Top 5 | Top 10 |
| --- | --- | --- | --- |
| Pick, role known | 38.1% | 80.8% | 93.0% |
| Pick, role unknown | 21.8% | 59.3% | 78.5% |
| Bans 1 to 6 | 21.2% | 61.5% | 77.4% |
| Bans 7 to 10 | 16.9% | 51.6% | 73.1% |

- **Is a black box better?** Gradient-boosted trees on the same evidence reach 39.0% and 81.9% with the role known. We gave up about a point for a model that can say why.
- **Is the live update worth it?** A top five printed before the series finds 57, 49, 38, 36 and 29% of the picks in Games 1 to 5. The live one finds 82, 83, 76, 79 and 68%.
- **Do the chances mean anything?** When Undercut says a champion has a 55% chance to be gone by a later game, that happens 54% of the time. It is a little too sure at the top: 88% said, 78% happened. "Leave it and they play it this series": of those rated about 44%, 40% were played.

## 4. The rest of the series

After every ban and pick, Undercut plays the remaining games forward: each player's likely picks lower the chance that a champion is still there for everybody else. A Game 5 that may never happen counts for less than Game 2.

How likely later games are comes from team ratings and the series score. In best-of-fives a one-game lead is worth about 9.9 win-rate points beyond the ratings (90% range 6.1 to 13.5); in best-of-threes nothing (0.1). Before the series, Undercut expects 58.6% of best-of-fives to reach Game 4 and 23.9% to reach Game 5. In the data 58.3% and 22.7% did.

## 5. What wins

Popular advice, tested on up to 1,581 games. Every test allows for team strength and side. Ranges are 90% intervals.

| People say | Result |
| --- | --- |
| Draft what fits, not what is popular | **Yes.** A pick that fits very well goes with +3.2 points of win rate (1.0 to 5.4), one that fits with +2.0 (0.3 to 3.7). Popularity: 0.0 (−2.2 to 2.2) |
| Synergy wins games | Yes, +2.6 (0.4 to 4.8) for a clearly better-fitting draft |
| You need AP and AD | Everyone does it: 97% of drafts are 35 to 75% physical, so there is nothing to compare |
| Save the counterpick for top | No sign of it: −5 gold at 15 minutes (−79 to 69) |
| Some counters are an X factor | No more than luck would give, across 433 lane matchups (p = 0.74) |
| Take away their comfort picks | +1.3 (−0.7 to 3.3), so not proven |
| Hot champions stay hot | A little, +2.3 (0.1 to 4.5) |
| Draft bot and support as a pair | Probably: a good pair gains about 100 gold by 15 minutes over an average one (p = 0.04) |
| First pick is worth more than blue side | Too early to say. Blue side is worth +4.4 (0.3 to 8.4), first pick −0.6 (−4.7 to 3.5) |

These are links, not proof of cause. Teams that draft well may also do other things well that ratings do not capture.

**Stars.** The advice on our own picks turns this into one to three stars: one if the player really plays it, one if it fits this draft, one more if it fits very well. Between equal stars, fit counts at its measured value. After that come two judgements of ours that the data could not settle: denying a champion they would play later in the series, and how natural the pick is for our player.

## 6. Scouting without fooling ourselves

Look at a hundred things about a team and a few will always seem odd. So each habit is compared with the rest of the league over the same months, gets a probability that luck alone explains it, and must survive a correction for how many things were checked (Benjamini-Hochberg, 10%). It must also be big enough to matter and still hold in the team's latest games. For LYON, 115 things were checked and three passed. A few more are shown under "Maybe".

## 7. The same arithmetic in the browser

The tested model is Python; the one people use is TypeScript. `golden.py` writes exact answers for real draft moments and `parity.test.ts` checks the browser engine against them to six decimals: pick, ban and role chances, the look-ahead, series odds and fit.

## 8. Limits

- New signings and new champions start with little history. With fewer than 15 stage games for a player, the app says how many it has seen instead of counting what he has left. A suggested pick he has never played on stage says so on the card.
- Damage types come from 2025. A champion that has since been built differently, or was hardly played that year, leans on Riot's damage type for it.
- A draft moves win odds by a few points. Players do the rest.
- The model says what teams usually do. The best coaches are the ones who do something else.
