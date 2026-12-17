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

	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 0, Running: true, SegmentID: 10}, t0)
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
	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 60, Running: true, SegmentID: 11}, t0.Add(2*time.Second))
	e.tick(t0.Add(2100 * time.Millisecond))
	if len(sender.calls) != 2 || sender.calls[1].addr != "/composition/layers/2/clips/4/connect" {
		t.Fatalf("segment 11 calls=%v", sender.calls)
	}
	// BACK to segment 10: entering again refires its marker.
	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 0, Running: true, SegmentID: 10}, t0.Add(3*time.Second))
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
	e.syncAs("poll", ShowSync{SessionID: 3, PositionSec: 0, Running: true, RundownID: 7, SegmentID: 10, APIBase: srv.URL + "/api", AccessToken: "tok-abc"}, t0)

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
	e.syncAs("poll", ShowSync{SessionID: 5, PositionSec: 0, Running: true, RundownID: 7}, t0)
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

	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 0, Running: true, RundownID: 7, SegmentID: 10, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0)
	e.loopTick(t0)
	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 60, Running: true, RundownID: 7, SegmentID: 11, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0.Add(2*time.Second))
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
	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 0, Running: true, SegmentID: 10}, t0)
	e.tick(t0.Add(100 * time.Millisecond))
	if e.status().FiredCount != 1 {
		t.Fatalf("precondition firedCount=%d", e.status().FiredCount)
	}
	// Zero-session syncs (heartbeat cleanup / backend prime before any show
	// sync) must not wipe the counter.
	e.syncAs("poll", ShowSync{SessionID: 0, PositionSec: 0, Running: false}, t0.Add(time.Second))
	e.syncAs("poll", ShowSync{SessionID: 0, PositionSec: 0, Running: true, SegmentID: 10}, t0.Add(2*time.Second))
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
	e.syncAs("poll", ShowSync{SessionID: 3, PositionSec: 0, Running: false, SegmentID: 10}, t0)
	e.tick(t0.Add(100 * time.Millisecond))
	if len(sender.calls) != 0 {
		t.Fatalf("fired while not running: %v", sender.calls)
	}
	e.syncAs("poll", ShowSync{SessionID: 3, PositionSec: 0, Running: true, SegmentID: 10}, t0.Add(time.Second))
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
	// No frontend show-position pushes from here on (polls must drive).
	e.primeBackend(7, srv.URL+"/api", "tok")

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

// Regression: a slow session-poll response for a previously bound rundown
// must never flip the binding back after the frontend moved it to the live
// show's rundown. That flip-flop re-fired segment markers alternately
// between two clips roughly every second.
func TestStaleSessionPollDoesNotFlipBinding(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		now := time.Now()
		snap := func(id, seg int) string {
			return fmt.Sprintf(`{"id":%d,"rundownId":%d,"status":"running","isPaused":false,"segment":{"id":%d,"title":"Seg","durationSec":300},"startedAt":%q,"pausedAt":null,"totalPauseSec":0,"serverNow":%q}`,
				id, id, seg, now.Add(-10*time.Second).Format(time.RFC3339), now.Format(time.RFC3339))
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/resolume-state"):
			fmt.Fprint(w, `{"blackout":null,"masterMute":null,"desiredBlackout":null,"desiredMasterMute":null,"pending":false,"updatedAt":null}`)
		case strings.HasSuffix(r.URL.Path, "/rundowns/7/session"):
			once.Do(func() { close(entered) })
			<-release
			fmt.Fprint(w, snap(70, 700))
		case strings.HasSuffix(r.URL.Path, "/rundowns/8/session"):
			fmt.Fprint(w, snap(80, 800))
		case strings.HasSuffix(r.URL.Path, "/rundowns/7/resolume-markers"):
			fmt.Fprint(w, `[{"id":7,"name":"Seg7","triggerType":"segment_start","timecodeSec":null,"segmentId":700,"segmentTitle":"A","layer":1,"clip":7,"value":1,"oscAddress":null,"enabled":true}]`)
		case strings.HasSuffix(r.URL.Path, "/rundowns/8/resolume-markers"):
			fmt.Fprint(w, `[{"id":8,"name":"Seg8","triggerType":"segment_start","timecodeSec":null,"segmentId":800,"segmentTitle":"B","layer":2,"clip":8,"value":1,"oscAddress":null,"enabled":true}]`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	sender := &fakeSender{}
	e := testEngine(t, sender)
	t0 := time.Now()
	// Binding starts on rundown 7 (e.g. primed earlier from the Resolume page).
	e.syncAs("poll", ShowSync{SessionID: 70, PositionSec: 0, Running: true, RundownID: 7, SegmentID: 70, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0)

	// Engine poll for rundown 7 goes in flight and stalls (slow LAN/server).
	go e.maybePollSession(t0)
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("session poll never reached the fake backend")
	}

	// Frontend Showtime heartbeat moves the binding to the live show (rundown 8).
	e.syncAs("poll", ShowSync{SessionID: 80, PositionSec: 0, Running: true, RundownID: 8, SegmentID: 800, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0)
	e.loopTick(t0) // fetches rundown-8 markers; segment 800 marker fires
	if len(sender.calls) != 1 || sender.calls[0].addr != "/composition/layers/2/clips/8/connect" {
		t.Fatalf("rundown-8 segment marker should fire exactly once: %v", sender.calls)
	}

	// The stale rundown-7 poll finally lands. It must be dropped, not adopted.
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if len(sender.calls) != 1 {
			break
		}
		e.loopTick(time.Now())
		time.Sleep(10 * time.Millisecond)
	}
	st := e.status()
	if st.RundownID != 8 || st.SegmentID != 800 {
		t.Fatalf("stale poll flipped the binding: %+v", st)
	}
	if len(sender.calls) != 1 {
		t.Fatalf("stale poll caused extra fires: %v", sender.calls)
	}
}

// Same-rundown variant: a poll captured before NEXT (old segment) landing
// after the frontend already pushed the new segment must not roll the
// segment back and re-fire the previous segment's marker.
func TestStaleSessionPollSameRundownDoesNotRollBackSegment(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		now := time.Now()
		snap := func(seg int) string {
			return fmt.Sprintf(`{"id":9,"rundownId":7,"status":"running","isPaused":false,"segment":{"id":%d,"title":"Seg","durationSec":300},"startedAt":%q,"pausedAt":null,"totalPauseSec":0,"serverNow":%q}`,
				seg, now.Add(-10*time.Second).Format(time.RFC3339), now.Format(time.RFC3339))
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/resolume-state"):
			fmt.Fprint(w, `{"blackout":null,"masterMute":null,"desiredBlackout":null,"desiredMasterMute":null,"pending":false,"updatedAt":null}`)
		case strings.HasSuffix(r.URL.Path, "/session"):
			once.Do(func() { close(entered) })
			<-release
			fmt.Fprint(w, snap(10))
		case strings.HasSuffix(r.URL.Path, "/resolume-markers"):
			fmt.Fprint(w, `[{"id":1,"name":"Seg10","triggerType":"segment_start","timecodeSec":null,"segmentId":10,"segmentTitle":"A","layer":1,"clip":1,"value":1,"oscAddress":null,"enabled":true},{"id":2,"name":"Seg11","triggerType":"segment_start","timecodeSec":null,"segmentId":11,"segmentTitle":"B","layer":1,"clip":2,"value":1,"oscAddress":null,"enabled":true}]`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	sender := &fakeSender{}
	e := testEngine(t, sender)
	t0 := time.Now()
	// Seed backend markers directly (no loopTick yet, so no poll is in
	// flight) and fire the segment-10 marker via a plain frontend sync.
	// Seeding must come AFTER the sync: the rundown-change branch clears
	// backendMarkers/backendLoaded.
	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 0, Running: true, RundownID: 7, SegmentID: 10, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0)
	e.backendLoaded = true
	e.backendMarkers = []resolvedMarker{
		{Key: "backend:1", Name: "Seg10", TriggerType: "segment_start", SegmentID: 10, Layer: 1, Clip: 1, Value: 1, Enabled: true},
		{Key: "backend:2", Name: "Seg11", TriggerType: "segment_start", SegmentID: 11, Layer: 1, Clip: 2, Value: 1, Enabled: true},
	}
	e.tick(t0)
	if len(sender.calls) != 1 || sender.calls[0].addr != "/composition/layers/1/clips/1/connect" {
		t.Fatalf("precondition segment-10 fire missing: %v", sender.calls)
	}

	// Poll captured at segment 10 stalls in flight...
	go e.maybePollSession(t0.Add(2 * time.Second))
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("session poll never reached the fake backend")
	}
	// ...owner presses NEXT; frontend pushes segment 11 immediately.
	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 30, Running: true, RundownID: 7, SegmentID: 11, APIBase: srv.URL + "/api", AccessToken: "tok"}, t0.Add(2*time.Second))
	e.tick(t0.Add(2100 * time.Millisecond))
	if len(sender.calls) != 2 || sender.calls[1].addr != "/composition/layers/1/clips/2/connect" {
		t.Fatalf("segment-11 marker should fire once: %v", sender.calls)
	}

	// Stale segment-10 poll lands: dropped, no rollback re-fire.
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if len(sender.calls) != 2 {
			break
		}
		e.loopTick(time.Now())
		time.Sleep(10 * time.Millisecond)
	}
	st := e.status()
	if st.SegmentID != 11 {
		t.Fatalf("stale same-rundown poll rolled the segment back: %+v", st)
	}
	if len(sender.calls) != 2 {
		t.Fatalf("stale poll caused extra fires: %v", sender.calls)
	}
}

// The frontend snapshot can lag the backend by many seconds (socket lag in
// the desktop webview — measured 7-16s in the field log), so frontend syncs
// must never move segment/session: the engine poll (REST, always fresh) is
// the sole authority. Frontend syncs still carry binding creds + position.
func TestFrontendSyncCannotMoveSegment(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/session") {
			now := time.Now()
			fmt.Fprintf(w, `{"id":9,"rundownId":7,"status":"running","isPaused":false,"segment":{"id":11,"title":"Seg","durationSec":300},"startedAt":%q,"pausedAt":null,"totalPauseSec":0,"serverNow":%q}`,
				now.Add(-10*time.Second).Format(time.RFC3339), now.Format(time.RFC3339))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	sender := &fakeSender{}
	e := testEngine(t, sender)
	app := &App{resolume: e}
	t0 := time.Now()
	e.primeBackend(7, srv.URL+"/api", "tok")
	e.backendLoaded = true
	e.backendMarkers = []resolvedMarker{
		{Key: "backend:1", Name: "Seg10", TriggerType: "segment_start", SegmentID: 10, Layer: 1, Clip: 1, Value: 1, Enabled: true},
		{Key: "backend:2", Name: "Seg11", TriggerType: "segment_start", SegmentID: 11, Layer: 1, Clip: 2, Value: 1, Enabled: true},
	}
	// Frontend heartbeat (even carrying a segment) must not adopt it.
	app.SyncShowPosition(ShowSync{SessionID: 9, Running: true, RundownID: 7, SegmentID: 10, APIBase: srv.URL + "/api", AccessToken: "tok"})
	e.tick(t0)
	if st := e.status(); st.SegmentID != 0 || len(sender.calls) != 0 {
		t.Fatalf("frontend sync must not move segment: %+v calls=%v", st, sender.calls)
	}
	// Poll (fresh REST) adopts segment 11 and fires.
	e.maybePollSession(t0)
	e.tick(t0.Add(100 * time.Millisecond))
	if len(sender.calls) != 1 || sender.calls[0].addr != "/composition/layers/1/clips/2/connect" {
		t.Fatalf("poll should drive segment 11: %v", sender.calls)
	}
	// A later stale frontend push cannot roll the segment back.
	app.SyncShowPosition(ShowSync{SessionID: 9, Running: true, RundownID: 7, SegmentID: 10, APIBase: srv.URL + "/api", AccessToken: "tok"})
	e.tick(t0.Add(200 * time.Millisecond))
	if st := e.status(); st.SegmentID != 11 || len(sender.calls) != 1 {
		t.Fatalf("stale frontend push moved segment: %+v calls=%v", st, sender.calls)
	}
}

// Anti-flap: an instant A->B->A segment re-entry (sync transient) must not
// re-fire A's marker; a deliberate BACK seconds later still fires.
func TestSegmentAntiFlapSuppressesInstantRollback(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	t0 := time.Now()
	syncSeg := func(seg int, at time.Time) {
		e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 0, Running: true, RundownID: 7, SegmentID: seg, APIBase: "http://x/api", AccessToken: "tok"}, at)
	}
	syncSeg(10, t0)
	e.backendLoaded = true
	e.backendMarkers = []resolvedMarker{
		{Key: "backend:1", Name: "Seg10", TriggerType: "segment_start", SegmentID: 10, Layer: 1, Clip: 1, Value: 1, Enabled: true},
		{Key: "backend:2", Name: "Seg11", TriggerType: "segment_start", SegmentID: 11, Layer: 1, Clip: 2, Value: 1, Enabled: true},
	}
	e.tick(t0) // fire seg10
	syncSeg(11, t0.Add(100*time.Millisecond))
	e.tick(t0.Add(100 * time.Millisecond)) // fire seg11
	if len(sender.calls) != 2 {
		t.Fatalf("precondition fires missing: %v", sender.calls)
	}
	// Instant rollback to seg10 (transient disagreement): suppressed.
	syncSeg(10, t0.Add(300*time.Millisecond))
	e.tick(t0.Add(300 * time.Millisecond))
	if len(sender.calls) != 2 {
		t.Fatalf("instant rollback must be flap-suppressed: %v", sender.calls)
	}
	// Deliberate BACK after the flap window: fires normally.
	syncSeg(11, t0.Add(400*time.Millisecond))
	e.tick(t0.Add(400 * time.Millisecond))
	syncSeg(10, t0.Add(2*time.Second))
	e.tick(t0.Add(2 * time.Second))
	if len(sender.calls) != 3 || sender.calls[2].addr != "/composition/layers/1/clips/1/connect" {
		t.Fatalf("deliberate BACK after window must fire: %v", sender.calls)
	}
}

// A Resolume-page prime for a different rundown must not hijack the binding
// while a show is live on the current one; pre-show primes still rebind.
func TestPrimeDoesNotHijackRunningBinding(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	t0 := time.Now()
	e.syncAs("poll", ShowSync{SessionID: 9, PositionSec: 0, Running: true, RundownID: 8, SegmentID: 80, APIBase: "http://x/api", AccessToken: "tok"}, t0)

	e.primeBackend(7, "http://x/api", "tok")
	if st := e.status(); st.RundownID != 8 || st.SegmentID != 80 {
		t.Fatalf("prime hijacked the running binding: %+v", st)
	}

	// Same-rundown prime is harmless (credential refresh path).
	e.primeBackend(8, "http://x/api", "tok2")
	if st := e.status(); st.RundownID != 8 {
		t.Fatalf("same-rundown prime broke the binding: %+v", st)
	}

	// Not running: prime may rebind (pre-show setup on the Resolume page).
	e.syncAs("poll", ShowSync{SessionID: 9, Running: false}, t0.Add(time.Second))
	e.primeBackend(7, "http://x/api", "tok")
	if st := e.status(); st.RundownID != 7 {
		t.Fatalf("idle prime should rebind: %+v", st)
	}
}
