import { getScenarioScoreHistory, translateMessage } from "@/shared/lib";
import type { BenchmarkProgress, ScoreHistoryResult } from "@/shared/types";
import { useEffect, useMemo, useState } from "react";

type State = {
  result: ScoreHistoryResult | null;
  loading: boolean;
  error: string | null;
};

/**
 * Loads the local score history for every scenario in `progress`. Re-runs when
 * the progress object changes (e.g. after a new PB refreshes it); the backend
 * caches parsed files, so repeat calls only cost a directory listing.
 */
export function useBenchmarkProgressHistory(
  progress: BenchmarkProgress | null,
): State {
  const names = useMemo(
    () =>
      progress?.categories.flatMap((c) =>
        c.groups.flatMap((g) => g.scenarios.map((s) => s.name)),
      ) ?? [],
    [progress],
  );

  const [state, setState] = useState<State>({
    result: null,
    loading: false,
    error: null,
  });

  useEffect(() => {
    if (names.length === 0) {
      setState({ result: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    getScenarioScoreHistory(names)
      .then((result) => {
        if (!cancelled) setState({ result, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled)
          setState({
            result: null,
            loading: false,
            error: translateMessage(err),
          });
      });
    return () => {
      cancelled = true;
    };
  }, [names]);

  return state;
}
