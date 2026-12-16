package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestSegmentStartMarkerFiresOnSegmentEntry(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	e.backendLoaded = true
	e.backendMarkers = []resolvedMarker{
		{Key: "backend:1", TriggerType: "segment_start", SegmentID: 10, Layer: 2, Clip: 3, Value: 1, Enabled: true},
		{Key: "backend:2", TriggerType: "segment_start", SegmentID: 11, Layer: 2, Clip: 4, Value: 1, Enabled: true},
	}
	t0 := time.Now()

	e.sync(ShowSync{SessionID: 9, PositionSec: 0, Running: true, SegmentID: 10}, t0)
	e.tick(t0.Add(100 * time.Millisecond))
	if len(sender.calls) != 1 || sender.calls[0].addr != "/composition/layers/2/clips/3/connect" {
		t.Fatalf("initial segment calls=%v", sender.calls)
	}
	// Same segment again: no refire.
	e.tick(t0.Add(2 * time.Second))
	if len(sender.calls) != 1 {
		t.Fatalf("refired on same segment: %v", sender.calls)
	}
	// Move to segment 11: its marker fires.
	e.sync(ShowSync{SessionID: 9, PositionSec: 60, Running: true, SegmentID: 11}, t0.Add(2*time.Second))
	e.tick(t0.Add(2100 * time.Millisecond))
	if len(sender.calls) != 2 || sender.calls[1].addr != "/composition/layers/2/clips/4/connect" {
		t.Fatalf("segment 11 calls=%v", sender.calls)
	}
	// BACK to segment 10: entering again refires its marker.
	e.sync(ShowSync{SessionID: 9, PositionSec: 0, Running: true, SegmentID: 10}, t0.Add(3*time.Second))
	e.tick(t0.Add(3100 * time.Millisecond))
	if len(sender.calls) != 3 {
		t.Fatalf("re-entry calls=%v", sender.calls)
	}
}

func TestFetchBackendMarkersAndTimecodeFire(t *testing.T) {
	sawAuth := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth = r.Header.Get("Authorization")
		if r.URL.Path == "/api/rundowns/7/session" {
			w.Header().Set("Content-Type", "application/json")
			now := time.Now()
			fmt.Fprintf(w, `{"id":3,"rundownId":7,"status":"running","isPaused":false,"segment":{"id":10},"startedAt":%q,"pausedAt":null,"totalPauseSec":0,"serverNow":%q}`, now.Format(time.RFC3339), now.Format(time.RFC3339))
			return
		}
		if r.URL.Path == "/api/rundowns/7/resolume-state" {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"blackout":null,"masterMute":null,"desiredBlackout":null,"desiredMasterMute":null,"pending":false,"updatedAt":null}`)
			return
		}
		if r.URL.Path != "/api/rundowns/7/resolume-markers" || r.URL.Query().Get("enabledOnly") != "true" {
			t.Errorf("unexpected request %s?%s", r.URL.Path, r.URL.RawQuery)
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `[{"id":5,"name":"Bumper","triggerType":"timecode","timecodeSec":5,"segmentId":null,"segmentTitle":null,"layer":1,"clip":4,"value":1,"oscAddress":null,"enabled":true}]`)
	}))
	defer srv.Close()

	sender := &fakeSender{}
	e := testEngine(t, sender)
	t0 := time.Now()
	e.sync(ShowSync{SessionID: 3, PositionSec: 0, Running: true, RundownID: 7, SegmentID: 10, APIBase: srv.URL + "/api", AccessToken: "tok-abc"}, t0)

	e.loopTick(t0)
	if sawAuth != "Bearer tok-abc" {
		t.Fatalf("fetch auth=%q", sawAuth)
	}
	e.loopTick(t0.Add(6 * time.Second))
	if len(sender.calls) != 1 || sender.calls[0].addr != "/composition/layers/1/clips/4/connect" {
		t.Fatalf("backend marker calls=%v", sender.calls)
	}
}

func TestBackendMarkersTakePrecedenceOverLocal(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	e.mappings = []ClipMapping{{ID: "local-1", TimecodeSec: 5, Layer: 9, Clip: 9, Value: 1, Enabled: true}}

	t0 := time.Now()
	e.sync(ShowSync{SessionID: 5, PositionSec: 0, Running: true, RundownID: 7}, t0)
	// Simulate a successful backend fetch after the rundown was selected:
	// backend markers (none defined) now take precedence over local ones.
	e.backendLoaded = true
	e.backendMarkers = []resolvedMarker{}
	e.tick(t0.Add(10 * time.Second))
	if len(sender.calls) != 0 {
		t.Fatalf("local mapping fired despite backend precedence: %v", sender.calls)
	}
}

// Full production flow: heartbeat sync -> backend fetch -> segment change ->
// tick fires -> status must report the fired count (the operator-visible
// "terpicu sesi ini" indicator).
func TestFullSegmentFlowReportsFiredCount(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `[{"id":5,"name":"Bumper Seg","triggerType":"segment_start","timecodeSec":null,"segmentId":11,"segmentTitle":"Keynote","layer":2,"clip":4,"value":1,"oscAddress":null,"enabled":true}]`)
	}))
	defer srv.Close()

	sender := &fakeSender{}
	e := testEngine(t, sender)
	t0 := time.Now()

	e.sync(ShowSync{SessionID: 9, PositionSec: 0, Running: true, RundownID: 7, SegmentID: 10, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0)
	e.loopTick(t0)
	e.sync(ShowSync{SessionID: 9, PositionSec: 60, Running: true, RundownID: 7, SegmentID: 11, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0.Add(2*time.Second))
	e.loopTick(t0.Add(2100 * time.Millisecond))
	e.loopTick(t0.Add(3 * time.Second))

	st := e.status()
	if len(sender.calls) != 1 {
		t.Fatalf("expected 1 OSC send, got %v", sender.calls)
	}
	if st.FiredCount != 1 || st.LastFired == nil || st.LastFired.Name != "Bumper Seg" {
		t.Fatalf("status must report the fired marker: %+v last=%+v", st, st.LastFired)
	}
}

func TestSyncWithZeroSessionIDDDoesNotResetCounters(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	e.backendLoaded = true
	e.backendMarkers = []resolvedMarker{
		{Key: "backend:1", TriggerType: "segment_start", SegmentID: 10, Layer: 1, Clip: 1, Value: 1, Enabled: true},
	}
	t0 := time.Now()
	e.sync(ShowSync{SessionID: 9, PositionSec: 0, Running: true, SegmentID: 10}, t0)
	e.tick(t0.Add(100 * time.Millisecond))
	if e.status().FiredCount != 1 {
		t.Fatalf("precondition firedCount=%d", e.status().FiredCount)
	}
	// Zero-session syncs (heartbeat cleanup / backend prime before any show
	// sync) must not wipe the counter.
	e.sync(ShowSync{SessionID: 0, PositionSec: 0, Running: false}, t0.Add(time.Second))
	e.sync(ShowSync{SessionID: 0, PositionSec: 0, Running: true, SegmentID: 10}, t0.Add(2*time.Second))
	if got := e.status().FiredCount; got != 1 {
		t.Fatalf("zero-session sync reset firedCount to %d", got)
	}
}

func TestSegmentEntryWhileNotRunningFiresWhenShowStarts(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	e.backendLoaded = true
	e.backendMarkers = []resolvedMarker{
		{Key: "backend:1", TriggerType: "segment_start", SegmentID: 10, Layer: 1, Clip: 1, Value: 1, Enabled: true},
	}
	t0 := time.Now()
	// Segment observed before the show is marked running: the entry must
	// not be consumed/lost by a tick in that state.
	e.sync(ShowSync{SessionID: 3, PositionSec: 0, Running: false, SegmentID: 10}, t0)
	e.tick(t0.Add(100 * time.Millisecond))
	if len(sender.calls) != 0 {
		t.Fatalf("fired while not running: %v", sender.calls)
	}
	e.sync(ShowSync{SessionID: 3, PositionSec: 0, Running: true, SegmentID: 10}, t0.Add(time.Second))
	e.tick(t0.Add(1100 * time.Millisecond))
	if len(sender.calls) != 1 || e.status().FiredCount != 1 {
		t.Fatalf("entry lost: calls=%v fired=%d", sender.calls, e.status().FiredCount)
	}
}

func TestTestTriggerCountsTowardIndicator(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	app := &App{resolume: e}
	if err := app.TestTrigger(ClipMapping{ID: "backend:9", Name: "Manual", Layer: 1, Clip: 2, Value: 1, Enabled: true}); err != nil {
		t.Fatal(err)
	}
	st := e.status()
	if st.FiredCount != 1 || st.LastFired == nil || st.LastFired.Name != "Manual" {
		t.Fatalf("manual test trigger must count: fired=%d last=%+v", st.FiredCount, st.LastFired)
	}
}

// Engine-side session polling (regression test): automatic triggers used to
// depend entirely on the frontend Showtime page pushing show position. When
// the operator's desktop sat on the Resolume page instead — which still
// primes the backend binding, enough for blackout/mute polling and manual
// test fires — segment_start and timecode markers silently never fired. The
// engine now polls the session snapshot itself once primed, so auto triggers
// work from any page with no frontend pushes at all.
func TestEnginePollsSessionWithoutFrontendSync(t *testing.T) {
	var mu sync.Mutex
	segID := 10
	elapsedBase := 0.0 // fake show-elapsed seconds the fake backend reports
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/resolume-state"):
			fmt.Fprint(w, `{"blackout":null,"masterMute":null,"desiredBlackout":null,"desiredMasterMute":null,"pending":false,"updatedAt":null}`)
		case strings.HasSuffix(r.URL.Path, "/resolume-markers"):
			fmt.Fprint(w, `[{"id":5,"name":"SegMarker","triggerType":"segment_start","timecodeSec":null,"segmentId":11,"segmentTitle":"Keynote","layer":2,"clip":4,"value":1,"oscAddress":null,"enabled":true},{"id":6,"name":"TcMarker","triggerType":"timecode","timecodeSec":30,"segmentId":null,"segmentTitle":null,"layer":1,"clip":7,"value":1,"oscAddress":null,"enabled":true}]`)
		case strings.HasSuffix(r.URL.Path, "/session"):
			mu.Lock()
			defer mu.Unlock()
			now := time.Now()
			started := now.Add(-time.Duration(elapsedBase * float64(time.Second)))
			fmt.Fprintf(w, `{"id":9,"rundownId":7,"status":"running","isPaused":false,"segment":{"id":%d,"title":"Seg","durationSec":300},"startedAt":%q,"pausedAt":null,"totalPauseSec":0,"serverNow":%q}`,
				segID, started.Format(time.RFC3339), now.Format(time.RFC3339))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	sender := &fakeSender{}
	e := testEngine(t, sender)
	t0 := time.Now()
	// Prime ONLY the backend binding — exactly what the Resolume page does.
	// No further frontend show-position pushes from here on.
	e.sync(ShowSync{RundownID: 7, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0)

	e.loopTick(t0) // polls session (segment 10, elapsed ~0) + fetches markers
	if len(sender.calls) != 0 {
		t.Fatalf("fired before segment change: %v", sender.calls)
	}

	// Owner presses NEXT: the backend snapshot now reports segment 11.
	mu.Lock()
	segID = 11
	mu.Unlock()
	e.loopTick(t0.Add(1 * time.Second))
	if len(sender.calls) != 1 || sender.calls[0].addr != "/composition/layers/2/clips/4/connect" {
		t.Fatalf("segment marker did not fire from engine session poll: %v", sender.calls)
	}

	// Timecode 30s: report elapsed 29s, then let engine ticks estimate past it
	// (the production loop ticks every 100ms between 1s polls).
	mu.Lock()
	elapsedBase = 29
	mu.Unlock()
	e.loopTick(t0.Add(2 * time.Second))
	for i := 1; i <= 15; i++ {
		e.tick(t0.Add(2*time.Second + time.Duration(i)*100*time.Millisecond))
	}
	if len(sender.calls) != 2 || sender.calls[1].addr != "/composition/layers/1/clips/7/connect" {
		t.Fatalf("timecode marker did not fire from engine session poll: %v", sender.calls)
	}
}
