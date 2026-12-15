import { describe, expect, it } from "vitest";
import type { BenchmarkProgress } from "@/shared/types";
import {
  buildProgressTimeline,
  continuousRank,
  dayTicks,
  seriesChanges,
} from "./progressHistory";

// Baseline 0, then ranks at 100 / 200 / 300.
const T = [0, 100, 200, 300];

describe("continuousRank", () => {
  it("interpolates between thresholds", () => {
    expect(continuousRank(0, T)).toBe(0);
    expect(continuousRank(50, T)).toBeCloseTo(0.5);
    expect(continuousRank(100, T)).toBe(1);
    expect(continuousRank(240, T)).toBeCloseTo(2.4);
  });

  it("caps at the top rank and handles bad input", () => {
    expect(continuousRank(999, T)).toBe(3);
    expect(continuousRank(NaN, T)).toBe(0);
    expect(continuousRank(10, [])).toBe(0);
  });
});

const progress: BenchmarkProgress = {
  overallRank: 0,
  benchmarkProgress: 0,
  ranks: [
    { name: "A", color: "#a" },
    { name: "B", color: "#b" },
    { name: "C", color: "#c" },
  ],
  categories: [
    {
      name: "Clicking",
      groups: [
        {
          name: "Dynamic",
          scenarios: [
            { name: "S1", score: 250, scenarioRank: 2, thresholds: T },
            { name: "S2", score: 120, scenarioRank: 1, thresholds: T },
          ],
        },
      ],
    },
  ],
};

describe("buildProgressTimeline", () => {
  const timeline = buildProgressTimeline(progress, [
    {
      name: "s1", // matches case-insensitively
      runs: 3,
      days: [
        { date: "2026-01-01", best: 100, runs: 2 },
        { date: "2026-01-05", best: 80, runs: 1 }, // worse day: best-so-far holds
      ],
    },
    { name: "S2", runs: 1, days: [{ date: "2026-01-03", best: 200, runs: 1 }] },
  ]);

  it("carries best-so-far forward and averages up the tree", () => {
    expect(timeline.rows.map((r) => r.date)).toEqual([
      "2026-01-01",
      "2026-01-03",
      "2026-01-05",
    ]);
    const [d1, d3, d5] = timeline.rows;
    expect(d1.values["scn:0:0:0"]).toBe(1);
    expect(d1.values["scn:0:0:1"]).toBe(0); // unplayed yet
    expect(d1.values["sub:0:0"]).toBeCloseTo(0.5);
    expect(d3.values["cat:0"]).toBeCloseTo(1.5);
    expect(d5.values["scn:0:0:0"]).toBe(1);
    expect(d5.overall).toBeCloseTo(1.5);
    expect(timeline.maxRank).toBe(3);
  });

  it("flags scenarios where Kovaak's knows a better score than local files", () => {
    const s1 = timeline.coverage.find((c) => c.name === "S1")!;
    const s2 = timeline.coverage.find((c) => c.name === "S2")!;
    expect(s1.missingLocally).toBe(true); // API 250 > local 100
    expect(s2.missingLocally).toBe(false); // API 120 < local 200
  });

  it("computes changes since a point in time", () => {
    const since = new Date(2026, 0, 2).getTime();
    const changes = seriesChanges(timeline, "scenario", since);
    expect(changes.map((c) => c.delta)).toEqual([0, 2]);
  });
});

describe("dayTicks", () => {
  const day = (d: number, h = 0) => new Date(2026, 11, d, h).getTime();

  it("puts one tick per local midnight with no repeated days", () => {
    // Dec 11 00:00 to Dec 15 21:30 (the "now" anchor that caused a repeat).
    const ticks = dayTicks(day(11), day(15, 21));
    expect(ticks).toEqual([day(11), day(12), day(13), day(14), day(15)]);
  });

  it("skips a partial first day and thins long ranges", () => {
    expect(dayTicks(day(11, 9), day(13, 1))).toEqual([day(12), day(13)]);
    const long = dayTicks(day(1), new Date(2027, 11, 1).getTime(), 8);
    expect(long.length).toBeLessThanOrEqual(8);
    expect(new Set(long.map((t) => new Date(t).toDateString())).size).toBe(
      long.length,
    );
  });

  it("handles a range inside one day", () => {
    expect(dayTicks(day(11, 9), day(11, 10))).toEqual([day(11, 9)]);
  });
});
