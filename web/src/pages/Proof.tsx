import backtest from "../data/backtest.json";
import beliefs from "../data/beliefs.json";
import { signed } from "../ui/bits";
import { type Bar, Hidden, Reliability, StageLines } from "../ui/charts";

type Belief = {
  id: string;
  claim: string;
  verdict: string;
  effect?: number[];
  voices?: Record<string, number[]>;
  sources?: Record<string, number[]>;
  accuracy?: number[];
  late?: number[];
  by_role?: Record<string, number[]>;
  duos?: Record<string, number[]>;
  last?: number[];
};
/** "contested" is folded into the card about fit. */
const list = (beliefs.beliefs as Belief[]).filter((b) => b.id !== "contested");
const { scores, totals, reasons } = backtest;
/** Only there if the Oracle's Elixir files were read. */
const second = backtest.second_opinion as { seats: number; seats_same: number } | null;
const stale = backtest.stale.season_2026;
const five = backtest.length.best_of_5;

/** How far a kind of evidence sets the realistic champions apart at each stage; popularity in the first three picks is 100. */
const say = (voice: keyof typeof reasons.stages) =>
  reasons.stages[voice].map((v) => (100 * v) / reasons.stages.popular[0]);

const exact = (k: keyof typeof reasons.picks) => reasons.picks[k][1];
const inFive = (k: keyof typeof reasons.bans) => reasons.bans[k][2];
const HIDE_PICKS: Bar[] = [
  { name: "Everything", value: exact("all"), whole: true },
  { name: "No synergy", value: exact("team") },
  { name: "No matchups", value: exact("answer") },
  { name: "No popularity", value: exact("meta") },
  { name: "No player history", value: exact("player") },
];
const HIDE_BOARD = [
  {
    title: "First three bans",
    rows: [
      { name: "Everything", value: inFive("first three, all"), whole: true },
      { name: "Draft hidden", value: inFive("first three, no board") },
    ],
  },
  {
    title: "Last two bans",
    rows: [
      { name: "Everything", value: inFive("last two, all"), whole: true },
      { name: "Draft hidden", value: inFive("last two, no board") },
    ],
  },
];

/** The bin of the reliability chart that says about even odds. */
const even = backtest.gone.bins.reduce((a, b) => (Math.abs(b[0] - 55) < Math.abs(a[0] - 55) ? b : a));

const VERDICT: Record<string, { mark: string; text: string }> = {
  holds: { mark: "yes", text: "Yes" },
  rule: { mark: "yes", text: "Everyone does it" },
  nothing: { mark: "no", text: "No sign of it" },
  lean: { mark: "some", text: "Probably" },
  unclear: { mark: "some", text: "Too early" },
  rarely: { mark: "no", text: "Rarely gets there" },
};
/** The belief as people say it, and the one number that answers it. */
const SAY: Record<string, { say: string; answer: (b: Belief) => string }> = {
  strength: {
    say: "What wins in LCK and LPL wins here",
    answer: (b) =>
      `${signed(b.sources!.best[0])} pts going by their games alone, ${signed(b.effect![0])} with every league`,
  },
  fit: {
    say: "Draft what fits, not what's popular",
    answer: (b) => `${signed(b.effect![0])} pts per great fit, ${signed(b.voices!.meta[0])} for popular`,
  },
  synergy: {
    say: "Synergy matters more than meta",
    answer: (b) => `Hide it and exact picks drop ${b.accuracy![0].toFixed(0)}% to ${b.accuracy![1].toFixed(0)}%`,
  },
  flex: { say: "Flex picks win drafts", answer: (b) => `${signed(b.effect![0])} pts, within luck` },
  latebans: {
    say: "The last two bans are a different game",
    answer: (b) => `Hide the draft and they drop ${b.late![0].toFixed(0)}% to ${b.late![1].toFixed(0)}%`,
  },
  balance: { say: "You need AP and AD", answer: (b) => `${b.last![0]}% add AP when short of it` },
  counterpick: { say: "Save counterpick for top", answer: (b) => `${signed(b.by_role!.top[0], 0)} gold at 15` },
  xfactor: { say: "Some counters win lane", answer: () => "No more than luck" },
  comfort: { say: "Ban out their comfort", answer: (b) => `${signed(b.effect![0])} pts, within luck` },
  lead: { say: "Save something for Game 5", answer: () => `${Math.round(five.happened[4])}% get there` },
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
          <strong>{scores["WHAT live (role known)"].top5.toFixed(0)}%</strong>
          <span>of picks were in its top five for that player</span>
        </li>
        <li>
          <strong>{scores["NEXT PICK (role unknown)"].top5.toFixed(0)}%</strong>
          <span>from every champion in the game, without knowing the role</span>
        </li>
        {second && (
          <li>
            <strong>
              {second.seats_same.toLocaleString("en")}/{second.seats.toLocaleString("en")}
            </strong>
            <span>players' champions and roles match a second source, Oracle's Elixir</span>
          </li>
        )}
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
          <h2>Popularity opens a series. Comfort closes it.</h2>
          <StageLines
            unit=""
            ticks={[0, 50, 100]}
            stages={["1–3", "4–6", "7–10", "1–3", "4–6", "7–10"]}
            split={{ at: 3, left: "Games 1 and 2", right: "Game 3 on" }}
            lines={[
              { name: "Comfort", tone: "c", values: say("player") },
              { name: "Fits the draft", tone: "a", values: say("fit") },
              { name: "Popular", tone: "b", values: say("popular") },
            ]}
            caption="How much each one sways a pick, by pick number. Popularity at the start = 100"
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
          <h2>Hide one thing, and see what breaks</h2>
          <Hidden groups={[{ rows: HIDE_PICKS }]} caption="Next pick exactly right, 2026" />
        </section>
        <section>
          <h2>Early bans are blind. Late ones read the draft.</h2>
          <Hidden groups={HIDE_BOARD} caption="Next ban in its top five, 2026" />
        </section>
      </div>
      <div className="two">
        <section>
          <h2>
            When it says {even[0].toFixed(0)}%, it happens {even[1].toFixed(0)}%
          </h2>
          <Reliability
            bins={backtest.gone.bins as [number, number, number][]}
            caption="Champion gone by a later game, 2026"
          />
        </section>
        <section>
          <h2>What it can't see</h2>
          <ul className="limits">
            <li>Scrims and solo queue</li>
            {totals.elsewhere > 0 && (
              <li>
                What a player did in {(totals.elsewhere / 1000).toFixed(0)},000 matches from other leagues: those only
                teach it about champions
              </li>
            )}
            <li>New signings start with little history</li>
            <li>A draft moves win odds by about {beliefs.win.typical_swing} points. Players do the rest</li>
          </ul>
        </section>
      </div>
    </>
  );
}
