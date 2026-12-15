// Package scorehistory rebuilds per-scenario score history from every
// Kovaak's Stats.csv on disk. Unlike the runs store it is not limited to the
// recent-runs window, so it can back long-range progress views.
package scorehistory

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"refleks/internal/constants"
	"refleks/internal/models"
	"refleks/internal/runs/kovaaks"
)

const parseWorkers = 8

// StatsDirFunc resolves the Kovaak's stats directory at call time so that
// settings changes are picked up without rebuilding the service.
type StatsDirFunc func() string

type fileKey struct {
	path    string
	size    int64
	modTime time.Time
}

type parsedFile struct {
	score float64
	ok    bool
}

type Service struct {
	statsDir StatsDirFunc

	mu    sync.Mutex
	cache map[fileKey]parsedFile
}

func NewService(statsDir StatsDirFunc) *Service {
	return &Service{statsDir: statsDir, cache: make(map[fileKey]parsedFile)}
}

type candidate struct {
	key      fileKey
	scenario string // lower-cased
	played   time.Time
}

// GetScenarioScoreHistory returns daily best scores for each requested
// scenario across all local Stats.csv files. Scenario names match
// case-insensitively against the name embedded in the stats filename.
func (s *Service) GetScenarioScoreHistory(names []string) (models.ScoreHistoryResult, error) {
	dir := s.statsDir()
	result := models.ScoreHistoryResult{StatsDir: dir}
	if strings.TrimSpace(dir) == "" {
		return result, errors.New("kovaak's stats directory is not configured")
	}

	wanted := make(map[string]string, len(names)) // lower -> requested name
	for _, n := range names {
		if n = strings.TrimSpace(n); n != "" {
			wanted[strings.ToLower(n)] = n
		}
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		return result, err
	}

	var candidates []candidate
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), " Stats"+constants.StatsFileExt) {
			continue
		}
		result.FilesScanned++
		info, err := kovaaks.ParseFilename(e.Name())
		if err != nil {
			continue
		}
		lower := strings.ToLower(info.ScenarioName)
		if _, ok := wanted[lower]; !ok {
			continue
		}
		fi, err := e.Info()
		if err != nil {
			continue
		}
		candidates = append(candidates, candidate{
			key:      fileKey{path: filepath.Join(dir, e.Name()), size: fi.Size(), modTime: fi.ModTime()},
			scenario: lower,
			played:   info.DatePlayed,
		})
	}

	scores := s.scoresFor(candidates)

	type dayAgg struct {
		best float64
		runs int
	}
	perScenario := make(map[string]map[string]*dayAgg)
	for i, c := range candidates {
		p := scores[i]
		if !p.ok {
			result.ParseErrors++
			continue
		}
		days := perScenario[c.scenario]
		if days == nil {
			days = make(map[string]*dayAgg)
			perScenario[c.scenario] = days
		}
		day := c.played.Format("2006-01-02")
		agg := days[day]
		if agg == nil {
			agg = &dayAgg{best: p.score}
			days[day] = agg
		}
		if p.score > agg.best {
			agg.best = p.score
		}
		agg.runs++
	}

	for lower, requested := range wanted {
		h := models.ScenarioScoreHistory{Name: requested, Days: []models.ScenarioDayBest{}}
		for day, agg := range perScenario[lower] {
			h.Days = append(h.Days, models.ScenarioDayBest{Date: day, Best: agg.best, Runs: agg.runs})
			h.Runs += agg.runs
		}
		sort.Slice(h.Days, func(i, j int) bool { return h.Days[i].Date < h.Days[j].Date })
		result.Scenarios = append(result.Scenarios, h)
	}
	sort.Slice(result.Scenarios, func(i, j int) bool { return result.Scenarios[i].Name < result.Scenarios[j].Name })
	return result, nil
}

// scoresFor returns the parsed score for each candidate, index-aligned.
// Stats files are written once, so results are cached by path+size+mtime.
func (s *Service) scoresFor(candidates []candidate) []parsedFile {
	out := make([]parsedFile, len(candidates))
	var todo []int

	s.mu.Lock()
	for i, c := range candidates {
		if p, ok := s.cache[c.key]; ok {
			out[i] = p
		} else {
			todo = append(todo, i)
		}
	}
	s.mu.Unlock()

	if len(todo) == 0 {
		return out
	}

	jobs := make(chan int)
	var wg sync.WaitGroup
	for w := 0; w < parseWorkers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				out[i] = parseScore(candidates[i].key.path)
			}
		}()
	}
	for _, i := range todo {
		jobs <- i
	}
	close(jobs)
	wg.Wait()

	s.mu.Lock()
	for _, i := range todo {
		s.cache[candidates[i].key] = out[i]
	}
	s.mu.Unlock()
	return out
}

func parseScore(path string) parsedFile {
	data, err := kovaaks.ParseStatsFile(path)
	if err != nil {
		return parsedFile{}
	}
	return parsedFile{score: data.Summary.Score, ok: true}
}
