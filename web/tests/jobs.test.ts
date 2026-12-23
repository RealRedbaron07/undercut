import { describe, expect, it } from "vitest";
import { has } from "../src/engine/jobs";
import type { Champ } from "../src/engine/log";

const champ = (phys: number, ...classes: string[]): Champ => ({
  id: 0,
  name: "X",
  key: "X",
  phys,
  weight: 0.2,
  classes,
});

describe("what a champion is for", () => {
  it("follows Riot's classes, the second one included", () => {
    expect(has(champ(0.6, "Vanguard", "Juggernaut"), "tank")).toBe(true);
    expect(has(champ(0.9, "Marksman", "Artillery"), "artillery")).toBe(true);
    expect(has(champ(0.2, "Catcher"), "tank")).toBe(false);
    expect(has({ ...champ(0.2), classes: undefined }, "tank")).toBe(false);
  });
  it("counts a champion with a good part of both kinds of damage as both", () => {
    expect([has(champ(0.55), "ap"), has(champ(0.55), "ad")]).toEqual([true, true]);
    expect([has(champ(0.95), "ap"), has(champ(0.95), "ad")]).toEqual([false, true]);
    expect([has(champ(0.05), "ap"), has(champ(0.05), "ad")]).toEqual([true, false]);
  });
});
