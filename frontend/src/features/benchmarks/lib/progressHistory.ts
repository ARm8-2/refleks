import type {
  BenchmarkProgress,
  ScenarioScoreHistory,
} from "@/shared/types";

/**
 * Progress-over-time reconstruction for one benchmark difficulty.
 *
 * History comes from local Stats.csv files (daily best per scenario); ranks are
 * scored against the thresholds in the current progress payload. Past ranks
 * therefore use today's thresholds, and runs that never reached this machine's
 * stats folder are missing.
 */

export type HistoryLevel = "category" | "subcategory" | "scenario";

export type HistorySeries = {
  key: string;
  label: string;
  level: HistoryLevel;
  categoryIndex: number;
  color?: string;
};

/** One point in time. `values[key]` is a continuous rank (see continuousRank). */
export type HistoryRow = {
  date: string;
  time: number;
  overall: number;
  values: Record<string, number>;
};

export type ScenarioCoverage = {
  name: string;
  runs: number;
  localBest: number;
  kovaaksBest: number;
  /** Kovaak's knows a better score than any local file (runs missing locally). */
  missingLocally: boolean;
};

export type ProgressTimeline = {
  maxRank: number;
  series: HistorySeries[];
  rows: HistoryRow[];
  coverage: ScenarioCoverage[];
};

/**
 * Maps a score onto a continuous rank scale. `thresholds` includes the
 * backend's prepended baseline at index 0, so thresholds[k] is the score
 * needed for rank k. A result of 2.4 means rank 2 achieved and 40% of the way
 * to rank 3. Range is [0, thresholds.length - 1].
 */
export function continuousRank(score: number, thresholds: number[]): number {
  const n = thresholds.length - 1;
  if (n < 1 || !(score > 0)) return 0;
  for (let i = 0; i < n; i += 1) {
    const low = thresholds[i];
    const high = thresholds[i + 1];
    if (score < high) {
      if (!(high > low)) return i;
      return i + Math.max(0, Math.min(1, (score - low) / (high - low)));
    }
  }
  return n;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function toLocalTime(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
}

type ScenarioSlot = {
  key: string;
  thresholds: number[];
  days: Map<string, number>;
  categoryIndex: number;
  groupKey: string;
};

export function buildProgressTimeline(
  progress: BenchmarkProgress,
  history: ScenarioScoreHistory[],
): ProgressTimeline {
  const byName = new Map<string, ScenarioScoreHistory>();
  for (const h of history) byName.set(h.name.toLowerCase(), h);

  const series: HistorySeries[] = [];
  const slots: ScenarioSlot[] = [];
  const coverage: ScenarioCoverage[] = [];
  const groupMembers = new Map<string, string[]>();
  const categoryMembers = new Map<string, string[]>();
  const allDates = new Set<string>();
  let maxRank = 0;

  progress.categories.forEach((category, ci) => {
    const catKey = `cat:${ci}`;
    series.push({
      key: catKey,
      label: category.name,
      level: "category",
      categoryIndex: ci,
      color: category.color,
    });
    categoryMembers.set(catKey, []);

    category.groups.forEach((group, gi) => {
      const groupKey = `sub:${ci}:${gi}`;
      series.push({
        key: groupKey,
        label: group.name
          ? `${category.name} · ${group.name}`
          : category.name,
        level: "subcategory",
        categoryIndex: ci,
        color: group.color || category.color,
      });
      groupMembers.set(groupKey, []);

      group.scenarios.forEach((scenario, si) => {
        const key = `scn:${ci}:${gi}:${si}`;
        series.push({
          key,
          label: scenario.name,
          level: "scenario",
          categoryIndex: ci,
          color: group.color || category.color,
        });
        groupMembers.get(groupKey)!.push(key);
        categoryMembers.get(catKey)!.push(key);
        maxRank = Math.max(maxRank, scenario.thresholds.length - 1);

        const h = byName.get(scenario.name.toLowerCase());
        const days = new Map<string, number>();
        let localBest = 0;
        for (const day of h?.days ?? []) {
          days.set(day.date, day.best);
          allDates.add(day.date);
          localBest = Math.max(localBest, day.best);
        }
        slots.push({
          key,
          thresholds: scenario.thresholds,
          days,
          categoryIndex: ci,
          groupKey,
        });
        coverage.push({
          name: scenario.name,
          runs: h?.runs ?? 0,
          localBest,
          kovaaksBest: scenario.score,
          missingLocally: scenario.score > localBest + 1e-6,
        });
      });
    });
  });

  const dates = [...allDates].sort();
  const bestSoFar = new Map<string, number>();
  const rows: HistoryRow[] = dates.map((date) => {
    const values: Record<string, number> = {};
    for (const slot of slots) {
      const today = slot.days.get(date);
      if (today !== undefined) {
        bestSoFar.set(slot.key, Math.max(bestSoFar.get(slot.key) ?? 0, today));
      }
      values[slot.key] = continuousRank(
        bestSoFar.get(slot.key) ?? 0,
        slot.thresholds,
      );
    }
    for (const [key, members] of groupMembers) {
      values[key] = mean(members.map((m) => values[m]));
    }
    for (const [key, members] of categoryMembers) {
      values[key] = mean(members.map((m) => values[m]));
    }
    return {
      date,
      time: toLocalTime(date),
      overall: mean(slots.map((s) => values[s.key])),
      values,
    };
  });

  return { maxRank, series, rows, coverage };
}

/** Returns the last row on or before `time`, or null if none. */
export function rowAtOrBefore(
  rows: HistoryRow[],
  time: number,
): HistoryRow | null {
  let found: HistoryRow | null = null;
  for (const row of rows) {
    if (row.time > time) break;
    found = row;
  }
  return found;
}

export type SeriesChange = {
  series: HistorySeries;
  start: number;
  end: number;
  delta: number;
};

/**
 * Change in continuous rank between `sinceTime` and the latest row for every
 * series at `level`. Series that did not exist yet start at 0.
 */
export function seriesChanges(
  timeline: ProgressTimeline,
  level: HistoryLevel,
  sinceTime: number,
): SeriesChange[] {
  const last = timeline.rows[timeline.rows.length - 1];
  if (!last) return [];
  const first = rowAtOrBefore(timeline.rows, sinceTime);
  return timeline.series
    .filter((s) => s.level === level)
    .map((s) => {
      const start = first?.values[s.key] ?? 0;
      const end = last.values[s.key] ?? 0;
      return { series: s, start, end, delta: end - start };
    });
}

/**
 * X-axis ticks at local midnights between `start` and `end`, thinned to at
 * most `maxTicks` with a whole-day step, so date-only labels never repeat.
 */
export function dayTicks(start: number, end: number, maxTicks = 8): number[] {
  if (!(end >= start)) return [];
  const first = new Date(start);
  first.setHours(0, 0, 0, 0);
  if (first.getTime() < start) first.setDate(first.getDate() + 1);
  const days: number[] = [];
  for (const d = new Date(first); d.getTime() <= end; d.setDate(d.getDate() + 1)) {
    days.push(d.getTime());
  }
  // Range shorter than a day with no midnight inside: one tick at the start.
  if (days.length === 0) return [start];
  const step = Math.max(1, Math.ceil(days.length / Math.max(1, maxTicks)));
  return days.filter((_, i) => i % step === 0);
}
