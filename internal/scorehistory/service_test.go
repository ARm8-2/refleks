package scorehistory

import (
	"os"
	"path/filepath"
	"testing"
)

func writeStats(t *testing.T, dir, scenario, stamp string, score string) {
	t.Helper()
	name := scenario + " - Challenge - " + stamp + " Stats.csv"
	body := "Kill #,Timestamp,Bot\n1,00:00:01.000,bot\n\nScore:," + score + "\nScenario:," + scenario + "\n"
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestGetScenarioScoreHistory(t *testing.T) {
	dir := t.TempDir()
	writeStats(t, dir, "Air Pure", "2026.05.22-19.03.01", "800.5")
	writeStats(t, dir, "Air Pure", "2026.05.22-20.00.00", "900")
	writeStats(t, dir, "Air Pure", "2026.05.23-10.00.00", "850")
	writeStats(t, dir, "Other", "2026.05.23-10.00.00", "1")
	if err := os.WriteFile(filepath.Join(dir, "junk.csv"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	svc := NewService(func() string { return dir })
	res, err := svc.GetScenarioScoreHistory([]string{"air pure", "Missing"})
	if err != nil {
		t.Fatal(err)
	}
	if res.FilesScanned != 4 {
		t.Fatalf("filesScanned = %d, want 4", res.FilesScanned)
	}
	if len(res.Scenarios) != 2 {
		t.Fatalf("scenarios = %d, want 2", len(res.Scenarios))
	}
	missing, air := res.Scenarios[0], res.Scenarios[1]
	if missing.Name != "Missing" || missing.Runs != 0 || len(missing.Days) != 0 {
		t.Fatalf("unexpected missing entry: %+v", missing)
	}
	if air.Name != "air pure" || air.Runs != 3 || len(air.Days) != 2 {
		t.Fatalf("unexpected air entry: %+v", air)
	}
	if d := air.Days[0]; d.Date != "2026-05-22" || d.Best != 900 || d.Runs != 2 {
		t.Fatalf("day0 = %+v", d)
	}
	if d := air.Days[1]; d.Date != "2026-05-23" || d.Best != 850 || d.Runs != 1 {
		t.Fatalf("day1 = %+v", d)
	}

	// Second call is served from cache and must give identical results.
	again, err := svc.GetScenarioScoreHistory([]string{"air pure"})
	if err != nil || again.Scenarios[0].Days[0].Best != 900 {
		t.Fatalf("cached call mismatch: %+v %v", again, err)
	}
}

func TestGetScenarioScoreHistoryNoDir(t *testing.T) {
	svc := NewService(func() string { return "" })
	if _, err := svc.GetScenarioScoreHistory([]string{"x"}); err == nil {
		t.Fatal("expected error for unconfigured dir")
	}
}
