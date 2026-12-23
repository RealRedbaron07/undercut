import backtest from "../data/backtest.json";
import beliefs from "../data/beliefs.json";
import model from "../data/model.json";
import { signed } from "../ui/bits";
import { Reliability, StageLines } from "../ui/charts";

type Belief = {
  id: string;
  claim: string;
  verdict: string;
  effect?: number[];
  by_role?: Record<string, number[]>;
  duos?: Record<string, number[]>;
  last?: number[];
};
/** "contested" is folded into the card about fit. */
const list = (beliefs.beliefs as Belief[]).filter((b) => b.id !== "contested");
const popular = (beliefs.beliefs as Belief[]).find((b) => b.id === "contested")!.effect![0];
const stale = backtest.stale.season_2026;
const five = backtest.length.best_of_5;
const live = backtest.scores;

/** Weight of one clue at each stage of a series, against the first three picks of an early game. */
const pull = (clue: "contested" | "synergy") => {
  const v = model.what_live.flat().map((w) => w[clue]);
  return v.map((x) => (100 * x) / v[0]);
};

const VERDICT: Record<string, { mark: string; text: string }> = {
  holds: { mark: "yes", text: "Yes" },
  small: { mark: "some", text: "A little" },
  rule: { mark: "yes", text: "Everyone does it" },
  nothing: { mark: "no", text: "No sign of it" },
  lean: { mark: "some", text: "Probably" },
  unclear: { mark: "some", text: "Too early" },
  rarely: { mark: "no", text: "Rarely gets there" },
};
/** The belief as people say it, and the one number that answers it. */
const SAY: Record<string, { say: string; answer: (b: Belief) => string }> = {
  fit: {
    say: "Draft what fits, not what's popular",
    answer: (b) => `${signed(b.effect![0])} pts per great fit, ${popular.toFixed(1)} for popular`,
  },
  synergy: { say: "Synergy wins games", answer: (b) => `${signed(b.effect![0])} pts win rate` },
  balance: { say: "You need AP and AD", answer: (b) => `${b.last![0]}% add AP when short of it` },
  counterpick: { say: "Save counterpick for top", answer: (b) => `${signed(b.by_role!.top[0], 0)} gold at 15` },
  xfactor: { say: "Some counters win lane", answer: () => "No more than luck" },
  comfort: { say: "Ban out their comfort", answer: (b) => `${signed(b.effect![0])} pts, within luck` },
  lead: { say: "Save something for Game 5", answer: () => `${Math.round(five.happened[4])}% get there` },
  form: { say: "Hot champions stay hot", answer: (b) => `${signed(b.effect![0])} pts win rate` },
  duos: { say: "Draft bot lane as a pair", answer: (b) => `${b.duos!["bot+support"][1]} gold at 15` },
  firstpick: { say: "First pick beats blue side", answer: (b) => `${signed(b.effect![0])} pts win rate` },
};

export function Proof() {
  return (
    <>
      <div className="page-head">
        <h1>
          Can you trust it? <span>learned on 2025, tested on 2026</span>
        </h1>
      </div>
      <ul className="figures">
        <li>
          <strong>{live["WHAT live (role known)"].top5.toFixed(0)}%</strong>
          <span>of picks were in its top five for that player</span>
        </li>
        <li>
          <strong>{live["NEXT PICK (role unknown)"].top5.toFixed(0)}%</strong>
          <span>from all 150 champions, without knowing the role</span>
        </li>
        <li>
          <strong>210/210</strong>
          <span>players, roles and champions match gol.gg in 21 sampled games</span>
        </li>
      </ul>
      <div className="two">
        <section>
          <h2>A printed top five goes stale. A live one holds up.</h2>
          <StageLines
            stages={stale.printed.map((_, i) => `Game ${i + 1}`)}
            notes={stale.n.map((v) => `${v.toLocaleString("en")} picks`)}
            lines={[
              { name: "Undercut, live", tone: "a", values: stale.live },
              { name: "Printed list", tone: "b", values: stale.printed },
            ]}
            caption="Real picks found in a top five, 2026"
          />
        </section>
        <section>
          <h2>Popularity fades, synergy takes over</h2>
          <StageLines
            unit=""
            ticks={[0, 50, 100, 150]}
            stages={["1–3", "4–6", "7–10", "1–3", "4–6", "7–10"]}
            split={{ at: 3, left: "Games 1 and 2", right: "Game 3 on" }}
            lines={[
              { name: "Synergy", tone: "a", values: pull("synergy") },
              { name: "Popularity", tone: "b", values: pull("contested") },
            ]}
            caption="What predicts the next pick, by pick number. First three picks = 100"
          />
        </section>
      </div>
      <section>
        <h2>Draft talk, tested</h2>
        <ul className="beliefs">
          {list.map((b) => (
            <li key={b.id} data-mark={VERDICT[b.verdict].mark}>
              <b>“{SAY[b.id].say}”</b>
              <strong>{VERDICT[b.verdict].text}</strong>
              <span>{SAY[b.id].answer(b)}</span>
            </li>
          ))}
        </ul>
      </section>
      <div className="two">
        <section>
          <h2>When it says 55%, it happens 54%</h2>
          <Reliability
            bins={backtest.gone.bins as [number, number, number][]}
            caption="Champion gone by a later game, 2026"
          />
        </section>
        <section>
          <h2>What it can't see</h2>
          <ul className="limits">
            <li>Scrims and solo queue</li>
            <li>LPL, international events, LCK 2026 and LEC Summer 2026: not in the hackathon data</li>
            <li>New signings start with little history</li>
            <li>A draft moves win odds by about {beliefs.win.typical_swing} points. Players do the rest</li>
          </ul>
        </section>
      </div>
    </>
  );
}
