package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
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
