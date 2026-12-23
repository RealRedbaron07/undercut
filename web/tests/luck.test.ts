import { describe, expect, it } from "vitest";
import { luckOfAverage, luckOfCount, luckOfSeries, standOut } from "../src/engine/luck";

/** Expected values come from SciPy (binom, ttest_1samp) and from counting every possible draw by brute force. */
describe("luck", () => {
  it("matches the exact binomial", () => {
    expect(luckOfCount(27, 35, 0.5)).toBeCloseTo(0.00188, 4);
    expect(luckOfCount(4, 13, 0.13)).toBeCloseTo(0.15529, 4);
    expect(luckOfCount(5, 10, 0.5)).toBe(1);
  });
  it("is close to Student's t for small samples", () => {
    expect(luckOfAverage([1, 2, 3, 4, 5], 0)).toBeCloseTo(0.0132, 2);
    expect(luckOfAverage([0.31, 0.12, 0.44, 0.27, 0.19, 0.36, 0.22, 0.41, 0.05, 0.33, 0.29, 0.18], 0.15)).toBeCloseTo(
      0.00603,
      3,
    );
  });
  it("counts repeated bans inside a series as one decision", () => {
    const league = [0, 0, 0, 0, 0.5, 1, 1 / 3];
    expect(luckOfSeries([1, 0.5, 1 / 3], league)).toBeCloseTo(0.081633, 5);
  });
  it("raises the bar with every extra thing that was looked at", () => {
    expect(standOut([0.004, 0.5, 0.9])).toEqual([true, false, false]);
    expect(standOut([0.004, ...Array.from({ length: 99 }, (_, i) => 0.05 + i / 110)])[0]).toBe(false);
  });
  it("finds next to nothing in a league where every team is average", () => {
    let x = 7;
    const random = () => (x = (x * 16807) % 2147483647) / 2147483647;
    let listed = 0;
    for (let team = 0; team < 200; team++) {
      const luck = Array.from({ length: 100 }, () => {
        let k = 0;
        for (let g = 0; g < 35; g++) k += random() < 0.3 ? 1 : 0;
        return luckOfCount(k, 35, 0.3);
      });
      listed += standOut(luck).filter(Boolean).length ? 1 : 0;
    }
    expect(listed / 200).toBeLessThan(0.12);
  });
});
