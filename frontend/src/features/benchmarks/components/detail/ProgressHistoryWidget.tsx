import {
  Loading,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Widget,
} from "@/shared/components";
import type { ChartConfig } from "@/shared/components/ui/chart";
import {
  ChartContainer,
  ChartTooltip,
} from "@/shared/components/ui/chart";
import { SegmentedControl } from "@/shared/components/ui/segmented-control";
import { useChartAnimation, usePersistedState } from "@/shared/hooks";
import { CHART_STYLE, STORAGE_KEYS } from "@/shared/lib";
import { getLocale, useI18n } from "@/shared/lib/i18n";
import type { BenchmarkProgress, RankDef } from "@/shared/types";
import { TrendingUp } from "lucide-react";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { useBenchmarkProgressHistory } from "../../hooks/useBenchmarkProgressHistory";
import { adjustColorForTheme, formatNumber } from "../../lib/detailFormatting";
import {
  buildProgressTimeline,
  dayTicks,
  rowAtOrBefore,
  seriesChanges,
  type HistoryLevel,
  type HistorySeries,
  type ProgressTimeline,
} from "../../lib/progressHistory";

type Level = "overall" | HistoryLevel;
type Range = "30d" | "90d" | "1y" | "all";

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_DAYS: Record<Range, number | null> = {
  "30d": 30,
  "90d": 90,
  "1y": 365,
  all: null,
};
// Validated categorical order (see --series-* in index.css). Past eight
// series the hues repeat with a dash pattern, so no two lines share both.
const SERIES_COLORS = Array.from(
  { length: 8 },
  (_, i) => `var(--series-${i + 1})`,
);
const SERIES_DASHES = [undefined, "7 4", "2 3"] as const;

type SeriesStyle = { color: string; dash?: string };

function seriesStyle(index: number): SeriesStyle {
  const n = SERIES_COLORS.length;
  return {
    color: SERIES_COLORS[index % n],
    dash: SERIES_DASHES[Math.floor(index / n) % SERIES_DASHES.length],
  };
}
const OVERALL_KEY = "overall";

type Props = { progress: BenchmarkProgress };

/** "2.4" -> "B +40%" style label using the benchmark's rank names. */
function rankLabel(value: number, ranks: RankDef[], unranked: string): string {
  const whole = Math.floor(value + 1e-9);
  const name = whole <= 0 ? unranked : (ranks[whole - 1]?.name ?? `#${whole}`);
  const frac = value - whole;
  if (whole >= ranks.length || frac < 0.005) return name;
  return `${name} +${Math.round(frac * 100)}%`;
}

export function ProgressHistoryWidget({ progress }: Props) {
  const { t } = useI18n();
  const { result, loading, error } = useBenchmarkProgressHistory(progress);
  const [level, setLevel] = usePersistedState<Level>(
    STORAGE_KEYS.benchmarksDetailHistoryLevel,
    "category",
  );
  const [range, setRange] = usePersistedState<Range>(
    STORAGE_KEYS.benchmarksDetailHistoryRange,
    "all",
  );
  const [categoryFilter, setCategoryFilter] = useState<number | "all">("all");
  const [highlight, setHighlight] = useState<string | null>(null);

  const timeline = useMemo<ProgressTimeline | null>(
    () =>
      result ? buildProgressTimeline(progress, result.scenarios ?? []) : null,
    [progress, result],
  );

  const now = Date.now();
  const rangeDays = RANGE_DAYS[range];
  const firstTime = timeline?.rows[0]?.time ?? now;
  const startTime =
    rangeDays === null ? firstTime : Math.max(firstTime, now - rangeDays * DAY_MS);

  const visibleSeries = useMemo<HistorySeries[]>(() => {
    if (!timeline) return [];
    if (level === "overall") {
      return [
        {
          key: OVERALL_KEY,
          label: t("benchmarks.progressHistory.levelOverall"),
          level: "category",
          categoryIndex: -1,
        },
      ];
    }
    return timeline.series.filter(
      (s) =>
        s.level === level &&
        (categoryFilter === "all" || s.categoryIndex === categoryFilter),
    );
  }, [timeline, level, categoryFilter, t]);

  // Styles follow the entity: each series keeps its slot from the full list
  // for its level, so the category filter never repaints a line.
  // Categories keep the benchmark's own colors to match the table labels.
  const styleFor = useMemo(() => {
    const map = new Map<string, SeriesStyle>();
    map.set(OVERALL_KEY, seriesStyle(0));
    if (!timeline) return map;
    const counters: Record<string, number> = {};
    for (const s of timeline.series) {
      const i = (counters[s.level] = (counters[s.level] ?? -1) + 1);
      map.set(
        s.key,
        s.level === "category" && s.color
          ? { color: adjustColorForTheme(s.color, "var(--card)", 0.94) }
          : seriesStyle(i),
      );
    }
    return map;
  }, [timeline]);

  // Chart rows: clip to range, anchor a point at the range start and at "now"
  // so step lines span the whole window.
  const chartData = useMemo(() => {
    if (!timeline || timeline.rows.length === 0) return [];
    const flatten = (time: number, row: (typeof timeline.rows)[number]) => {
      const out: Record<string, number> = { time, [OVERALL_KEY]: row.overall };
      for (const s of visibleSeries) {
        if (s.key !== OVERALL_KEY) out[s.key] = row.values[s.key] ?? 0;
      }
      return out;
    };
    const data: Record<string, number>[] = [];
    const anchor = rowAtOrBefore(timeline.rows, startTime);
    if (anchor && anchor.time < startTime) data.push(flatten(startTime, anchor));
    for (const row of timeline.rows) {
      if (row.time >= startTime) data.push(flatten(row.time, row));
    }
    const last = timeline.rows[timeline.rows.length - 1];
    data.push(flatten(Math.max(now, last.time), last));
    return data;
    // `now` is intentionally excluded: it only extends the final step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeline, visibleSeries, startTime]);

  const changes = useMemo(() => {
    if (!timeline || level === "overall") {
      if (!timeline || timeline.rows.length === 0) return [];
      const last = timeline.rows[timeline.rows.length - 1];
      const start = rowAtOrBefore(timeline.rows, startTime)?.overall ?? 0;
      return [
        {
          series: visibleSeries[0],
          start,
          end: last.overall,
          delta: last.overall - start,
        },
      ];
    }
    const keys = new Set(visibleSeries.map((s) => s.key));
    return seriesChanges(timeline, level, startTime)
      .filter((c) => keys.has(c.series.key))
      .sort((a, b) => b.delta - a.delta || b.end - a.end);
  }, [timeline, level, startTime, visibleSeries]);

  const missing = timeline?.coverage.filter((c) => c.missingLocally) ?? [];
  const hasRuns = (timeline?.rows.length ?? 0) > 0;
  const unranked = t("benchmarks.progressHistory.unranked");
  const maxRank = timeline?.maxRank ?? progress.ranks.length;

  const chartConfig: ChartConfig = Object.fromEntries(
    visibleSeries.map((s) => [
      s.key,
      { label: s.label, color: styleFor.get(s.key)?.color },
    ]),
  );

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl<Level>
        size="sm"
        value={level}
        onValueChange={setLevel}
        options={[
          { value: "overall", label: t("benchmarks.progressHistory.levelOverall") },
          { value: "category", label: t("benchmarks.progressHistory.levelCategory") },
          {
            value: "subcategory",
            label: t("benchmarks.progressHistory.levelSubcategory"),
          },
          { value: "scenario", label: t("benchmarks.progressHistory.levelScenario") },
        ]}
      />
      {(level === "subcategory" || level === "scenario") && (
        <Select
          value={String(categoryFilter)}
          onValueChange={(v) => setCategoryFilter(v === "all" ? "all" : Number(v))}
        >
          <SelectTrigger className="h-8 w-auto min-w-[8rem] px-2 text-xs bg-secondary">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              {t("benchmarks.progressHistory.allCategories")}
            </SelectItem>
            {progress.categories.map((c, i) => (
              <SelectItem key={`${c.name}-${i}`} value={String(i)}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <SegmentedControl<Range>
        size="sm"
        value={range}
        onValueChange={setRange}
        options={[
          { value: "30d", label: t("benchmarks.progressHistory.range30d") },
          { value: "90d", label: t("benchmarks.progressHistory.range90d") },
          { value: "1y", label: t("benchmarks.progressHistory.range1y") },
          { value: "all", label: t("benchmarks.progressHistory.rangeAll") },
        ]}
      />
    </div>
  );

  return (
    <Widget
      icon={TrendingUp}
      title={t("benchmarks.progressHistory.title")}
      description={t("benchmarks.progressHistory.description")}
      headerAction={controls}
      className="mt-4"
    >
      {loading && !timeline && <Loading />}
      {error && (
        <div className="rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive">
          {error}
        </div>
      )}
      {timeline && !hasRuns && (
        <div className="rounded-xl bg-secondary p-4 text-sm text-muted-foreground">
          {t("benchmarks.progressHistory.noHistory")}
        </div>
      )}
      {timeline && hasRuns && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
            <HistoryChart
              data={chartData}
              series={visibleSeries}
              config={chartConfig}
              styleFor={styleFor}
              highlight={highlight}
              maxRank={maxRank}
              ranks={progress.ranks}
              unranked={unranked}
              domainStart={startTime}
            />
            <div className="min-w-0">
              <div className="mb-2 text-xs font-medium text-muted-foreground">
                {t("benchmarks.progressHistory.changeHeading")}
              </div>
              <div className="max-h-[20rem] space-y-1 overflow-auto pr-1">
                {changes.map((c) => (
                  <div
                    key={c.series.key}
                    className="flex items-center gap-2 rounded-lg bg-secondary px-2.5 py-1.5 text-xs"
                    onMouseEnter={() => setHighlight(c.series.key)}
                    onMouseLeave={() => setHighlight(null)}
                  >
                    <LineSwatch style={styleFor.get(c.series.key)} />
                    <span className="min-w-0 flex-1 truncate text-foreground">
                      {c.series.label}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {rankLabel(c.end, progress.ranks, unranked)}
                    </span>
                    <span
                      className={`w-12 shrink-0 text-right tabular-nums ${
                        c.delta > 0.005
                          ? "text-emerald-500"
                          : "text-muted-foreground"
                      }`}
                    >
                      {c.delta > 0.005 ? "+" : ""}
                      {formatNumber(c.delta, 2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1 text-xs text-muted-foreground">
            {result && (
              <div>
                {t("benchmarks.progressHistory.filesScanned", {
                  count: result.filesScanned,
                })}
              </div>
            )}
            {missing.length > 0 && (
              <details>
                <summary className="cursor-pointer text-amber-500">
                  {t("benchmarks.progressHistory.coverageWarning", {
                    count: missing.length,
                    total: timeline.coverage.length,
                  })}
                </summary>
                <ul className="mt-1 space-y-0.5 pl-4">
                  {missing.map((m) => (
                    <li key={m.name}>
                      {m.name} —{" "}
                      {t("benchmarks.progressHistory.localBest", {
                        local: formatNumber(m.localBest, 1),
                        kovaaks: formatNumber(m.kovaaksBest, 1),
                      })}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      )}
    </Widget>
  );
}

let tickFormatter: Intl.DateTimeFormat | null = null;
let tickLocale: string | null = null;
function formatDateTick(time: number): string {
  const locale = getLocale();
  if (!tickFormatter || tickLocale !== locale) {
    tickLocale = locale;
    tickFormatter = new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      year: "2-digit",
    });
  }
  return tickFormatter.format(new Date(time));
}

function HistoryChart({
  data,
  series,
  config,
  styleFor,
  highlight,
  maxRank,
  ranks,
  unranked,
  domainStart,
}: {
  data: Record<string, number>[];
  series: HistorySeries[];
  config: ChartConfig;
  styleFor: Map<string, SeriesStyle>;
  highlight: string | null;
  maxRank: number;
  ranks: RankDef[];
  unranked: string;
  domainStart: number;
}) {
  const { ref, animationProps, revealed } = useChartAnimation({
    enabled: series.length <= 12,
  });
  const ticks = Array.from({ length: maxRank + 1 }, (_, i) => i);
  const domainEnd = data.length
    ? Math.max(domainStart, data[data.length - 1].time)
    : domainStart;
  const xTicks = dayTicks(domainStart, domainEnd);

  return (
    <ChartContainer
      ref={ref}
      config={config}
      className="aspect-auto h-[20rem] w-full"
    >
      <LineChart
        key={revealed ? "revealed" : "hidden"}
        data={data}
        margin={{ top: 12, right: 8, left: 0, bottom: 0 }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="time"
          type="number"
          scale="time"
          domain={[domainStart, domainEnd]}
          ticks={xTicks}
          interval={0}
          tickFormatter={formatDateTick}
          tickLine={false}
          axisLine={false}
          minTickGap={32}
        />
        <YAxis
          domain={[-0.15, maxRank]}
          ticks={ticks}
          interval={0}
          width={78}
          tickLine={false}
          axisLine={false}
          tickFormatter={(v: number) =>
            v <= 0 ? unranked : (ranks[v - 1]?.name ?? String(v))
          }
        />
        <ChartTooltip
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const items = [...payload].sort(
              (a, b) => Number(b.value) - Number(a.value),
            );
            return (
              <div className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs shadow-md">
                <div className="mb-1 font-medium">
                  {formatDateTick(Number(label))}
                </div>
                {items.slice(0, 12).map((p) => (
                  <div key={String(p.dataKey)} className="flex gap-2">
                    <span
                      className="mt-1 h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: p.color }}
                    />
                    <span className="flex-1 truncate">
                      {config[String(p.dataKey)]?.label}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {rankLabel(Number(p.value), ranks, unranked)}
                    </span>
                  </div>
                ))}
              </div>
            );
          }}
        />
        {series.map((s) => {
          const dim = highlight !== null && highlight !== s.key;
          return (
            <Line
              key={s.key}
              {...animationProps}
              type="stepAfter"
              dataKey={s.key}
              stroke={styleFor.get(s.key)?.color}
              strokeDasharray={styleFor.get(s.key)?.dash}
              strokeOpacity={dim ? 0.15 : 1}
              strokeWidth={
                highlight === s.key
                  ? CHART_STYLE.linePrimaryWidth + 1
                  : CHART_STYLE.linePrimaryWidth
              }
              dot={false}
              activeDot={{ r: CHART_STYLE.activePointRadius }}
            />
          );
        })}
      </LineChart>
    </ChartContainer>
  );
}

/** Legend mark that shows both the hue and the dash pattern of a line. */
function LineSwatch({ style }: { style?: SeriesStyle }) {
  return (
    <svg width="16" height="8" className="shrink-0" aria-hidden="true">
      <line
        x1="0"
        y1="4"
        x2="16"
        y2="4"
        stroke={style?.color}
        strokeWidth="2.5"
        strokeDasharray={style?.dash}
      />
    </svg>
  );
}
