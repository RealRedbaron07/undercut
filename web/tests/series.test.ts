import { describe, expect, it } from "vitest";
import { actor, bansOf, type DraftGame, gone, goneIn, isDone, picksOf, rules, STEPS } from "../src/engine/series";

const game = (steps: (number | null)[], extra: Partial<DraftGame> = {}): DraftGame => ({
  no: 1,
  weFirst: true,
  weBlue: true,
  steps,
  winner: null,
  ...extra,
});
const full = game(Array.from({ length: 20 }, (_, i) => i));

describe("draft order", () => {
  it("has ten bans, ten picks and five of each per team", () => {
    expect(STEPS.filter((s) => !s.pick)).toHaveLength(10);
    expect(STEPS.filter((s) => s.pick && s.first)).toHaveLength(5);
    expect(bansOf(full, "us")).toHaveLength(5);
    expect(picksOf(full, "them")).toHaveLength(5);
    expect(isDone(full)).toBe(true);
  });
  it("follows first pick, not side", () => {
    expect(actor(game([], { weFirst: false, weBlue: true }), 0)).toBe("them");
    expect(actor(game([], { weFirst: true, weBlue: false }), 0)).toBe("us");
  });
});

describe("Fearless", () => {
  const next = rules(30, [full]);
  it("burns every pick from both teams for the rest of the series", () => {
    for (const c of [...picksOf(full, "us"), ...picksOf(full, "them")]) expect(next.unburned[c]).toBe(0);
  });
  it("gives bans back in the next game, and remembers them", () => {
    for (const c of bansOf(full, "us")) {
      expect(next.open[c!]).toBe(1);
      expect(next.rebanned[c!]).toBe(1);
      expect(next.bannedBy.us[c!]).toBe(1);
    }
  });
  it("closes champions already used in the current draft", () => {
    const r = rules(30, [], game([3, null, 7]));
    expect([r.open[3], r.open[7], r.open[8]]).toEqual([0, 0, 1]);
    expect(r.unburned[3]).toBe(1);
  });
  it("keeps a ban to its own game and a pick for good, also while a draft is running", () => {
    // Six bans and a first pick, in Game 2.
    const now = game([20, 21, 22, 23, 24, 25, 26], { no: 2 });
    const during = goneIn(2, [full], now),
      later = goneIn(3, [full], now);
    for (const c of picksOf(full, "us")) expect([during.has(c), later.has(c)]).toEqual([true, true]);
    for (const c of bansOf(full, "us")) expect([during.has(c!), later.has(c!)]).toEqual([false, false]);
    expect([during.has(20), later.has(20)]).toEqual([true, false]);
    expect([during.has(26), later.has(26)]).toEqual([true, true]);
  });
  it("leaves 40 champions fewer by Game 5", () => {
    const past = [0, 1, 2, 3].map((g) =>
      game(
        Array.from({ length: 20 }, (_, i) => g * 20 + i),
        { no: g + 1 },
      ),
    );
    expect(rules(100, past).unburned.reduce((a, b) => a + b, 0)).toBe(60);
  });
});

describe("a banned champion", () => {
  it("comes back next game, while a picked one never does", () => {
    const now = game([0, 1, 2, 3, 4, 5, 6]);
    const during = rules(30, [], now),
      after = rules(30, [game([0, 1, 2, 3, 4, 5, 6, ...Array.from({ length: 13 }, (_, i) => 7 + i)])]);
    expect([during.open[0], during.open[6]]).toEqual([0, 0]);
    expect([after.open[0], after.open[6]]).toEqual([1, 0]);
  });
});

describe("chance gone", () => {
  it("keeps certainties and rises with the raw number", () => {
    expect(gone(0)).toBe(0);
    expect(gone(1)).toBe(1);
    expect(gone(0.6)).toBeGreaterThan(gone(0.4));
  });
});
