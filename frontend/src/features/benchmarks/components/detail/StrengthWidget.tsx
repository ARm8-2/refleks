import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Widget,
} from "@/shared/components";
import {
  useAnimatedNumber,
  useInView,
  usePersistedState,
  useReveal,
  REVEAL_DELAY_MS,
} from "@/shared/hooks";
import { STORAGE_KEYS, useI18n } from "@/shared/lib";
import type { BenchmarkProgress } from "@/shared/types";
import { useMemo } from "react";
import {
  adjustColorForTheme,
  formatNumber,
  normalizedRankProgress,
} from "../../lib/detailFormatting";

type Props = {
  progress: BenchmarkProgress;
};

type StrengthRow = {
  label: string;
  percent: number;
  avgScore: number;
  color: string;
  rankName: string;
};

type StrengthLevel = "category" | "subcategory" | "scenario";

const CARD_BACKGROUND = "var(--card)";

function StrengthBarRow({
  row,
  expanded,
  revealed,
}: {
  row: StrengthRow;
  expanded: boolean;
  revealed: boolean;
}) {
  const { t } = useI18n();
  // The bar and its percentage label share one animated value so they stay in
  // sync as the value counts up.
  const animated = useAnimatedNumber(row.percent, {
    active: revealed,
    delayMs: 0,
    durationMs: 800,
    initial: 0,
  });
  const shown = Math.round(animated);

  return (
    <div className="rounded-xl bg-secondary p-3">
      <div className="flex items-center justify-between gap-3 text-sm">
        <div
          className={`font-medium text-foreground truncate ${expanded ? "text-sm" : ""}`}
        >
          {row.label}
        </div>
        <div className="text-xs text-muted-foreground">
          {row.rankName} · {t("benchmarks.strength.avg")}{" "}
          {formatNumber(row.avgScore, 1)}
        </div>
      </div>

      <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full"
          style={{
            width: `${animated}%`,
            backgroundColor: row.color,
          }}
        />
      </div>

      <div className="mt-1 text-xs text-muted-foreground">{shown}%</div>
    </div>
  );
}

// Bars only animate once their list has been on screen for a moment; offscreen
// rows stay at zero so scrolling through a long table cannot trigger a burst.
function StrengthBarList({
  rows,
  expanded,
}: {
  rows: StrengthRow[];
  expanded: boolean;
}) {
  const { ref, inView } = useInView<HTMLDivElement>();
  const revealed = useReveal(inView, REVEAL_DELAY_MS);

  return (
    <div
      ref={ref}
      className={
        expanded
          ? "space-y-3 overflow-auto pr-1"
          : "space-y-2.5 max-h-[20rem] overflow-auto pr-1"
      }
    >
      {rows.map((row) => (
        <StrengthBarRow
          key={row.label}
          row={row}
          expanded={expanded}
          revealed={revealed}
        />
      ))}
    </div>
  );
}

export function StrengthWidget({ progress }: Props) {
  const { t, locale } = useI18n();
  const [level, setLevel] = usePersistedState<StrengthLevel>(
    STORAGE_KEYS.benchmarksDetailStrengthLevel,
    "category",
  );
  const levelControls = (
    <Select
      value={level}
      onValueChange={(value) => setLevel(value as StrengthLevel)}
    >
      <SelectTrigger className="h-8 min-w-[8.125rem] w-auto px-2 text-xs bg-secondary">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="category">
          {t("benchmarks.strength.scopeCategory")}
        </SelectItem>
        <SelectItem value="subcategory">
          {t("benchmarks.strength.scopeSubcategory")}
        </SelectItem>
        <SelectItem value="scenario">
          {t("benchmarks.strength.scopeScenario")}
        </SelectItem>
      </SelectContent>
    </Select>
  );

  const rows = useMemo<StrengthRow[]>(() => {
    const rankDefs = progress.ranks || [];

    const buildRow = (
      label: string,
      color: string,
      scenarios: Array<{
        scenarioRank: number;
        score: number;
        thresholds: number[];
      }>,
    ): StrengthRow => {
      if (!scenarios.length) {
        return {
          label,
          percent: 0,
          avgScore: 0,
          color,
          rankName: t("benchmarks.strength.unranked"),
        };
      }

      const values = scenarios.map((scenario) =>
        normalizedRankProgress(
          scenario.scenarioRank,
          scenario.score,
          scenario.thresholds,
        ),
      );
      const average =
        values.reduce((sum, value) => sum + value, 0) / values.length;
      const percent = Math.round(average * 100);
      const avgScore =
        scenarios.reduce(
          (sum, scenario) => sum + Number(scenario.score || 0),
          0,
        ) / scenarios.length;

      // `average` is in [0, 1] across all ranks; whole ranks achieved on
      // average pick the label, and zero means no rank yet.
      const wholeRanks = Math.min(
        rankDefs.length,
        Math.floor(average * rankDefs.length + 1e-9),
      );
      const rankIndex = wholeRanks > 0 ? wholeRanks - 1 : -1;

      return {
        label,
        percent,
        avgScore,
        color: adjustColorForTheme(
          rankDefs[rankIndex]?.color || color || "var(--primary)",
          CARD_BACKGROUND,
          0.94,
        ),
        rankName:
          rankDefs[rankIndex]?.name || t("benchmarks.strength.unranked"),
      };
    };

    const data: StrengthRow[] = [];
    if (level === "category") {
      for (const category of progress.categories) {
        data.push(
          buildRow(
            category.name,
            category.color || "var(--primary)",
            category.groups.flatMap((group) => group.scenarios),
          ),
        );
      }
    } else if (level === "subcategory") {
      for (const category of progress.categories) {
        for (const group of category.groups) {
          data.push(
            buildRow(
              group.name ? `${category.name}: ${group.name}` : category.name,
              group.color || category.color || "var(--primary)",
              group.scenarios,
            ),
          );
        }
      }
    } else {
      for (const category of progress.categories) {
        for (const group of category.groups) {
          for (const scenario of group.scenarios) {
            data.push(
              buildRow(scenario.name, category.color || "var(--primary)", [
                scenario,
              ]),
            );
          }
        }
      }
    }

    return data.sort(
      (a, b) => b.percent - a.percent || a.label.localeCompare(b.label),
    );
  }, [progress, level, locale]);

  const levelLabel =
    level === "category"
      ? t("benchmarks.strength.scopeCategory")
      : level === "subcategory"
        ? t("benchmarks.strength.scopeSubcategory")
        : t("benchmarks.strength.scopeScenario");

  const renderBody = (expanded: boolean) => {
    if (rows.length === 0) {
      return (
        <div className="rounded-xl bg-secondary p-4 text-sm text-muted-foreground">
          {t("benchmarks.strength.noData")}
        </div>
      );
    }

    return <StrengthBarList rows={rows} expanded={expanded} />;
  };

  return (
    <Widget
      title={t("benchmarks.strength.title")}
      description={t("benchmarks.strength.description", {
        level: levelLabel,
      })}
      headerAction={levelControls}
      modalTitle={t("benchmarks.strength.title")}
      modalControls={levelControls}
      modalContent={renderBody(true)}
      modalWidth="56.25rem"
      modalHeight="47.5rem"
    >
      {renderBody(false)}
    </Widget>
  );
}
