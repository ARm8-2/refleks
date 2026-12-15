package models

// ScenarioDayBest is one local calendar day of runs for a scenario.
type ScenarioDayBest struct {
	Date string  `json:"date"` // YYYY-MM-DD, local time
	Best float64 `json:"best"` // highest score that day (not cumulative)
	Runs int     `json:"runs"`
}

// ScenarioScoreHistory is the full local run history for one scenario,
// reconstructed from Kovaak's Stats.csv files.
type ScenarioScoreHistory struct {
	Name string            `json:"name"` // as requested by the caller
	Runs int               `json:"runs"`
	Days []ScenarioDayBest `json:"days"` // ascending by date
}

// ScoreHistoryResult is the response for a batch score history request.
type ScoreHistoryResult struct {
	StatsDir     string                 `json:"statsDir"`
	FilesScanned int                    `json:"filesScanned"`
	ParseErrors  int                    `json:"parseErrors"`
	Scenarios    []ScenarioScoreHistory `json:"scenarios"`
}
