# Methodology

What Undercut claims, how each claim was tested, and what it cannot see. The numbers come out of `make data` (stored in `web/src/data/backtest.json` and `beliefs.json`) and, for section 7, out of `python pipeline/tried.py`.

## 1. The data

**GRID**, from the hackathon: 745 League of Legends series, January 2025 to October 2026, from the LCK, LEC, LTA North and South, and the LCS. After dropping games without a complete draft, 1,731 games remain, which makes 34,602 picks and bans.

The feeds do not say who played which role, so `roles.py` works it out from how people play: the jungler has the most camps, the support the fewest minions, the bot laner lanes next to the support, and the mid laner is closest to the diagonal. The team's usual line-up then corrects the odd misread game. For 31 games the feed lists the picks by seat instead of by draft order. Those still say who plays what, but nothing about the order.

**Oracle's Elixir**, from outside: 19,380 more matches from every other professional league, LCK and LPL included. The meta does not stop at the edge of our data. These matches teach Undercut about **champions only**: what is played, banned and drafted together, and what wins. `outside.py` reads players and teams just long enough to count fairly (section 2) and drops the names before anything is saved. The hackathon licence does not allow combining its data with other data to profile people, and we do not.

**The two sources check each other.** All 1,731 of our games are also in Oracle's Elixir. Champion, seat and role agree in 17,310 of 17,310 cases, the winner in 1,731 of 1,731 games, and the pick order in 1,695 of 1,700.

**Champion facts** come from sources, not from our own guesses. Riot's classes drive the filters. The physical and magic damage of each champion is what it really dealt in the pro games of 2025, counted by Games of Legends.

## 2. The forecast

Three small models, asked in turn at every step of a draft:

| Model | Question |
| --- | --- |
| Who | Which role does the team fill now? |
| What | Which champion does that player take, among those still open? |
| Ban | Which champion does the team remove? One set of weights for the first three bans, another for the last two |

Each is a conditional logit: every open champion gets a score, the sum of a few named clues, and the scores become chances. That is why the app can always say why.

- **The player:** his recent picks, his results on them, and whether opponents keep banning a champion against him.
- **The meta:** what is popular this fortnight and this week, what is fought over, and what wins in the LCK, the LPL and at international events.
- **The draft:** how well a champion goes with allies and into enemies, role by role, its lane partner and lane matchup, how early it is usually picked, the AP/AD balance, and whether the other side wants it.

**Counting fairly.** Three rules keep strong players from bending the picture:

- A champion is not credited for being played by the better team. What counts is how much better the result was than the teams' ratings promised.
- One player repeating the same champion counts less each time. Otherwise one star's favourite looks like the meta.
- What the LCK and LPL *win* with counts. What is merely *popular* there does not get extra weight.

**Everything fades.** A player's pick counts half after 45 days, the meta after 14, a champion's win record after 150. Nothing after the moment being looked at is ever read.

**The stage matters.** Weights differ between Games 1 and 2 and Game 3 onward, and between the first three picks, the next three and the last four.

## 3. The test

The rule: learn on 2025, decide between ideas by walking forward through 2025, and look at 2026 only to report. `no_future.py` checks the rule the hard way. It deletes every later series and every later match from elsewhere and asks again: the forecasts do not change by a digit.

| 2026, never seen | Top 1 | Top 5 | Top 10 | Top 5 on GRID data alone |
| --- | --- | --- | --- | --- |
| Pick, role known | 43.8% | 86.0% | 95.0% | 80.8% |
| Pick, role unknown | 27.4% | 66.2% | 83.8% | 59.0% |
| First three bans of a team | 22.0% | 64.3% | 83.0% | 61.7% |
| Last two bans of a team | 18.8% | 54.3% | 76.8% | 51.8% |

That is 4,430 picks and 4,429 bans. The last column is our earlier version on the same drafts, before the other leagues and the clues they made possible.

- **Is a black box better?** No. Gradient-boosted trees on the same evidence reach 43.5% and 86.5% with the role known. A model that can say why costs nothing here.
- **Is the live update worth it?** A top five printed before the series finds 57, 50, 38, 36 and 29% of the picks in Games 1 to 5. The live one finds 87, 88, 82, 83 and 68%.
- **Do the chances mean anything?** When Undercut says a champion has a 55% chance to be gone by a later game, that happens 56% of the time. It is a little too sure at the top: 88% said, 79% happened. "Leave it and they play it this series": of those rated about 44%, 46% were played.

## 4. What it leans on

`reasons.py` hides one kind of evidence, learns again, and looks at how much worse 2026 gets.

| Hidden | Exact pick (43.8% with everything) |
| --- | --- |
| Who the champion goes with | 38.1% |
| Who it goes into | 42.2% |
| How popular it is | 42.4% |
| What the player usually plays | 42.6% |

**Popularity opens a series, comfort closes it.** In the first three picks of Games 1 and 2, popularity tells the realistic champions apart more than anything else. By the last picks of Game 3 it has the least to say, and the player's own pool the most.

**The last two bans are a different decision.** Hide the draft on the board, and the forecast of a team's first three bans stays the same (64.3% against 64.2% in the top five). The forecast of the last two falls from 54.3% to 45.3%. Early bans answer the last game, the meta and the players. Late bans close down what the other side would pick next. So Undercut learns the two separately, and never reads a late ban as a sign that a champion is strong.

## 5. The rest of the series

After every ban and pick, Undercut plays the remaining games forward: each player's likely picks lower the chance that a champion is still there for everybody else. A Game 5 that may never happen counts for less than Game 2.

How likely later games are comes from team ratings and the series score. In best-of-fives a one-game lead is worth about 9.9 win-rate points beyond the ratings (90% range 6.1 to 13.5); in best-of-threes nothing (−0.9, −5.7 to 3.9). Before the series, Undercut expects 58.6% of best-of-fives to reach Game 4 and 23.9% to reach Game 5. In the data 58.3% and 22.7% did.

## 6. What wins

Things people say, tested on up to 1,700 games. Every test allows for team strength, side and the series score. Ranges are 90% intervals.

| People say | Result |
| --- | --- |
| What wins in LCK and LPL wins here | **Yes, the clearest signal we found.** The draft with the stronger champions gains +6.6 points of win rate (4.4 to 8.8). Judged by LCK, LPL and international results alone it is +5.0 (2.8 to 7.2) |
| Draft what fits, not what is popular | **Yes.** Each pick that fits very well goes with +2.6 points (0.8 to 4.4). Popularity: −0.6 (−3.8 to 2.6). Comfort: 0.0 (−3.1 to 3.2) |
| Synergy matters more than the meta | Yes, for what pros pick (section 4). Both teams do it, though, so having more of it than the other side is no proven edge: +0.8 (−1.3 to 3.0) |
| You need AP and AD | Everyone does it: 97% of drafts are 35 to 75% physical, so there is nothing to compare |
| Flex picks win drafts | No sign of it: +0.1 (−2.1 to 2.2). About 15% of all picks go to champions that are played 10% or more in a second lane |
| Take away their comfort picks | +1.6 (−0.4 to 3.6), so not proven |
| Save the counterpick for top | No sign of it: −10 gold at 15 minutes (−84 to 64) |
| Some counters are an X factor | No more than luck would give, across 433 lane matchups (p = 0.74) |
| Draft bot and support as a pair | Probably: a good pair gains about 100 gold by 15 minutes over an average one (p = 0.04) |
| First pick is worth more than blue side | Too early to say. Blue side is worth +3.9 (−0.2 to 7.9), first pick −0.9 (−5.1 to 3.2) |

These are links, not proof of cause. Teams that draft well may also do other things well that ratings do not capture. Champion strength is the only draft measure that made win forecasts for 2026 better (log-loss 0.659 to 0.650). The typical draft moves the odds by 4.5 points.

**Stars.** The advice on our own picks turns this into three stars: one if the player really plays it, one if it fits this draft, one if it has been winning. Between equal stars, champions he has shown on stage go first, and then fit and strength count at their measured value. After that come two judgements of ours that the data could not settle: denying a champion they would play later in the series, and how natural the pick is for our player. A champion is starred for one player at most, even if two of them play it. Suggestions only fill roles that are probably still open. Where a flex pick makes that a guess, the coach can say who plays it. The forecast for the other side is not told.

## 7. Ideas that sounded right

Each changed one thing, learned on the months before and was judged on the months after, three times through 2025. The gain is in log-loss on 3,820 picks of North American and European teams: above zero helps, below zero hurts.

| Idea | Gain | Verdict |
| --- | --- | --- |
| Do without the other leagues | −0.0787 ± 0.0090 | By far the biggest step of the project |
| Give LCK and LPL popularity as much weight as our own | −0.0033 ± 0.0014 | No. They show what a champion can do, not what we will see |
| Count every pick in full, also one player's fifth Azir in a row | −0.0052 ± 0.0011 | No |
| Learn only from drafts in North America and Europe | −0.0100 ± 0.0028 | No, more leagues teach it better |

**Do win rates need to know the patch, the league or the lane?** We read each champion's record in nine ways and asked which one says most about who wins.

| How the record is read | Points for a clearly stronger draft | t |
| --- | --- | --- |
| All leagues, fading over 150 days (used) | +6.6 (4.4 to 8.8) | 4.9 |
| Leagues count by how alike their picks are to ours | +6.5 (4.3 to 8.6) | 4.8 |
| Four patches back count half | +6.2 (4.0 to 8.4) | 4.6 |
| Each lane, leaning on the other lanes where it has few games | +5.9 (3.7 to 8.1) | 4.4 |
| Fading over 30 days | +5.7 (3.5 to 7.9) | 4.3 |
| Each patch back counts half | +5.4 (3.2 to 7.6) | 4.1 |
| LCK, LPL and internationals only | +5.0 (2.8 to 7.2) | 3.8 |
| Each lane on its own | +4.9 (2.7 to 7.1) | 3.7 |
| Only the patch being played | +3.0 (0.8 to 5.2) | 2.3 |

A patch does change what is strong, but one patch is too few games to see it. The long memory wins. The same goes for lanes. Shen top and Shen support may well be worth different things, but the more a record listens to one lane, the worse it forecasts. So lanes decide who can play a champion, how popular it is there and what it goes with, and its strength is one number.

**Solo queue is not in.** We found no source with patch-by-patch history that allows this use. The closest thing we have are 12,570 games from regional leagues, and those are in.

## 8. Scouting without fooling ourselves

**Teams.** Look at a hundred things about a team and a few will always seem odd. So each habit is compared with the rest of the league over the same months, gets a probability that luck alone explains it, and must survive a correction for how many things were checked (Benjamini-Hochberg, 10%). It must also be big enough to matter and still hold in the team's latest games. A few more are shown under "Maybe".

**Players.** A rating is only fair if it lasts. We tried six on 114 players, once from the odd series of each player and once from the even ones, and compared:

| Rating | Agreement |
| --- | --- |
| Gold lead at 15 minutes | 0.61 |
| Opening bans he draws | 0.60 |
| Different champions he brings | 0.40 |
| Still on familiar champions from Game 3 on | 0.09 |
| Results off his comfort picks | 0.03 |
| How often he brings a new champion | 0.02 |

The first three are in the app, as ranks among players of the same role and league. The other three are luck and are not. Player ratings use the hackathon data alone.

## 9. The same arithmetic in the browser

The tested model is Python; the one people use is TypeScript. `golden.py` writes exact answers for real draft moments and `parity.test.ts` checks the browser engine against them to six decimals: pick, ban and role chances, champion strength, the look-ahead, series odds and fit.

## 10. Limits

- Solo queue is invisible to it, and so are scrims, unless the coach pastes them in. A scrim game then counts as half a stage game and fades like one. Half is our judgement: there is no public scrim data to test it on. It reaches that player's habits and nothing else, so without scrims every number here stays as it is.
- New signings start with little history. With fewer than 15 stage games for a player, the app says how many it has seen instead of counting what he has left. A suggested pick he has never played on stage says so on the card, or says "Scrims" if the coach added it.
- Damage types come from 2025. A champion that has since been built differently, or was hardly played that year, leans on Riot's damage type for it.
- A draft moves win odds by a few points. Players do the rest.
- The model says what teams usually do. The best coaches are the ones who do something else.
