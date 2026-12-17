package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/hypebeast/go-osc/osc"
)

// ---------------------------------------------------------------------------
// Resolume Arena OSC integration (desktop-only).
//
// The frontend reports the show-elapsed timeline position (seconds since
// show start, excluding pauses) via SyncShowPosition. This engine fires
// user-defined clip mappings exactly once per session when the timeline
// position crosses each mapping's timecode, sending OSC over UDP to
// Resolume (default 127.0.0.1:7000, Preferences -> OSC -> OSC Input on).
//
// Default clip address follows the Resolume OSC reference:
//   /composition/layers/{L}/clips/{C}/connect   (1-based, value 1 = trigger)
// A mapping may override the address entirely for free-form parameters
// (e.g. /composition/layers/1/video/opacity with value 0.5).
// ---------------------------------------------------------------------------

type ResolumeSettings struct {
	Host string `json:"host"`
	Port int    `json:"port"`
	// FeedbackPort is the UDP port this app listens on for Arena OSC
	// output (composition opacity/volume feedback for blackout/mute state).
	FeedbackPort int `json:"feedbackPort"`
}

// Composition-level parameters used for blackout + master-mute state.
// Resolume has no dedicated blackout/mute OSC addresses: blackout is the
// composition opacity at zero, master mute is the master volume at zero
// (both documented composition parameters, pollable with "?").
const (
	oscCompositionOpacity = "/composition/video/opacity"
	oscCompositionVolume  = "/composition/audio/volume"
	defaultFeedbackPort   = 7110
)

type ClipMapping struct {
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	TimecodeSec  float64 `json:"timecodeSec"`
	Layer        int     `json:"layer"`
	Clip         int     `json:"clip"`
	Value        float64 `json:"value"`
	OscAddress   string  `json:"oscAddress"`
	Enabled      bool    `json:"enabled"`
}

type ShowSync struct {
	SessionID   int     `json:"sessionId"`
	PositionSec float64 `json:"positionSec"`
	Running     bool    `json:"running"`
	Paused      bool    `json:"paused"`
	// Session binding: lets the engine fetch backend markers for this
	// rundown and react to segment changes.
	RundownID   int    `json:"rundownId"`
	SegmentID   int    `json:"segmentId"`
	APIBase     string `json:"apiBase"`
	AccessToken string `json:"accessToken"`
}

// resolvedMarker is the unified firing rule (backend markers + legacy local mappings).
type resolvedMarker struct {
	Key         string
	Name        string
	TriggerType string // "timecode" | "segment_start"
	TimecodeSec float64
	SegmentID   int
	Layer       int
	Clip        int
	Value       float64
	OscAddress  string
	Enabled     bool
}

func (m resolvedMarker) address() string {
	if strings.TrimSpace(m.OscAddress) != "" {
		return strings.TrimSpace(m.OscAddress)
	}
	return fmt.Sprintf("/composition/layers/%d/clips/%d/connect", m.Layer, m.Clip)
}

type FiredEvent struct {
	MappingID   string  `json:"mappingId"`
	Name        string  `json:"name"`
	Address     string  `json:"address"`
	Value       float64 `json:"value"`
	TimecodeSec float64 `json:"timecodeSec"`
	At          string  `json:"at"`
}

type ResolumeStatus struct {
	Running     bool        `json:"running"`
	Paused      bool        `json:"paused"`
	SessionID   int         `json:"sessionId"`
	RundownID   int         `json:"rundownId"`
	SegmentID   int         `json:"segmentId"`
	PositionSec float64     `json:"positionSec"`
	FiredCount  int         `json:"firedCount"`
	LastFired   *FiredEvent `json:"lastFired"`
}

type resolumeStore struct {
	Settings ResolumeSettings `json:"settings"`
	Mappings []ClipMapping    `json:"mappings"`
}

// --- OSC sender -------------------------------------------------------------

type oscSender interface {
	Send(address string, value float64, host string, port int) error
}

type udpOscSender struct{}

func (udpOscSender) Send(address string, value float64, host string, port int) error {
	client := osc.NewClient(host, port)
	msg := osc.NewMessage(address)
	// Resolume clip triggers expect the rising edge of a numeric 1. Integer
	// values go out as int32 (the form Resolume examples use); fractional
	// parameters (opacity etc.) go out as float32.
	if value == math.Trunc(value) && strings.HasSuffix(address, "/connect") {
		msg.Append(int32(value))
	} else {
		msg.Append(float32(value))
	}
	return client.Send(msg)
}

func addressFor(m ClipMapping) string {
	if strings.TrimSpace(m.OscAddress) != "" {
		return strings.TrimSpace(m.OscAddress)
	}
	return fmt.Sprintf("/composition/layers/%d/clips/%d/connect", m.Layer, m.Clip)
}

func validateMapping(m ClipMapping) (ClipMapping, error) {
	m.Name = strings.TrimSpace(m.Name)
	m.OscAddress = strings.TrimSpace(m.OscAddress)
	if math.IsNaN(m.TimecodeSec) || math.IsInf(m.TimecodeSec, 0) || m.TimecodeSec < 0 || m.TimecodeSec >= 24*3600 {
		return m, fmt.Errorf("timecode harus antara 00:00:00 dan 24:00:00")
	}
	if math.IsNaN(m.Value) || math.IsInf(m.Value, 0) {
		return m, fmt.Errorf("value tidak valid")
	}
	if m.OscAddress != "" {
		if !strings.HasPrefix(m.OscAddress, "/") || strings.Contains(m.OscAddress, " ") || len(m.OscAddress) > 255 {
			return m, fmt.Errorf("alamat OSC harus diawali '/' tanpa spasi (maks 255 karakter)")
		}
	} else {
		if m.Layer < 1 || m.Layer > 999 {
			return m, fmt.Errorf("layer harus 1–999")
		}
		if m.Clip < 1 || m.Clip > 999 {
			return m, fmt.Errorf("clip harus 1–999")
		}
	}
	return m, nil
}

// --- engine -----------------------------------------------------------------

type resolumeEngine struct {
	mu        sync.Mutex
	storePath string
	// store is the encrypted container when running against the real
	// default path; nil means legacy plain-file storage at storePath
	// (tests with temp paths keep hermetic file behavior).
	store    kvStore
	settings ResolumeSettings
	mappings []ClipMapping
	sender   oscSender

	sessionID    int
	running      bool
	paused       bool
	hasSync      bool
	lastPosition float64
	lastSync     time.Time
	fired        map[string]bool
	firedCount   int
	lastFired    *FiredEvent

	// Backend marker sync (per selected rundown).
	backendRundownID int
	segmentID        int
	lastSegFiredID   int
	segmentChanged   bool
	// syncGen bumps on every accepted rundown/session/segment change.
	// Session polls capture it at dispatch and drop their response when
	// it moved meanwhile (stale poll landing after fresher truth).
	syncGen uint64
	// Anti-flap window for instant A->B->A segment re-entries.
	prevSegmentID       int
	lastSegmentChangeAt time.Time
	apiBase          string
	accessToken      string
	backendMarkers   []resolvedMarker
	backendLoaded    bool
	lastFetch        time.Time
	lastSessionPoll  time.Time
	httpClient       *http.Client

	// Composition state (blackout / master mute) mirrored to the backend.
	feedbackServer    *osc.Server
	feedbackStarted   bool
	compOpacity       *float64
	compVolume        *float64
	prevOpacity       float64
	prevVolume        float64
	lastCompPoll      time.Time
	lastReportedState string
}

func resolumeStorePath() string {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		dir = "."
	}
	return filepath.Join(dir, "JSHOWMANAGEMENT", "resolume.json")
}

func newResolumeEngine(storePath string, sender oscSender) *resolumeEngine {
	e := &resolumeEngine{
		storePath:  storePath,
		settings:   ResolumeSettings{Host: "127.0.0.1", Port: 7000, FeedbackPort: defaultFeedbackPort},
		sender:     sender,
		fired:      map[string]bool{},
		httpClient: &http.Client{Timeout: 5 * time.Second},
	}
	if storePath == resolumeStorePath() {
		e.store = sharedStore()
	}
	e.load()
	return e
}

func (e *resolumeEngine) load() {
	var data []byte
	if e.store != nil {
		if stored, ok := e.store.Get("resolume.json"); ok {
			data = stored
		}
	}
	if len(data) == 0 {
		raw, err := os.ReadFile(e.storePath)
		if err != nil {
			return
		}
		data = raw
	}
	var store resolumeStore
	if json.Unmarshal(data, &store) != nil {
		return
	}
	if store.Settings.Host != "" && store.Settings.Port > 0 {
		e.settings = store.Settings
	}
	if e.settings.FeedbackPort <= 0 {
		e.settings.FeedbackPort = defaultFeedbackPort
	}
	if store.Mappings != nil {
		e.mappings = store.Mappings
	}
	sortMappings(e.mappings)
}

func (e *resolumeEngine) persistLocked() error {
	data, err := json.MarshalIndent(resolumeStore{Settings: e.settings, Mappings: e.mappings}, "", "  ")
	if err != nil {
		return err
	}
	if e.store != nil {
		return e.store.Put("resolume.json", data)
	}
	if err := os.MkdirAll(filepath.Dir(e.storePath), 0o755); err != nil {
		return err
	}
	tmp := e.storePath + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, e.storePath)
}

func sortMappings(ms []ClipMapping) {
	sort.SliceStable(ms, func(i, j int) bool { return ms[i].TimecodeSec < ms[j].TimecodeSec })
}

func (e *resolumeEngine) run() {
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for now := range ticker.C {
		e.loopTick(now)
	}
}

func (e *resolumeEngine) loopTick(now time.Time) {
	e.maybePollSession(now)
	e.maybeFetchMarkers(now)
	e.maybeSyncComposition(now)
	e.tick(now)
}

// maybeFetchMarkers refreshes backend markers for the synced rundown when
// credentials are known (every 5s, on segment change, or when the rundown
// selection changes). Fetch failures keep the last good marker set.
func (e *resolumeEngine) maybeFetchMarkers(now time.Time) {
	e.mu.Lock()
	rundownID := e.backendRundownID
	apiBase := e.apiBase
	token := e.accessToken
	changed := e.segmentChanged
	due := e.lastFetch.IsZero() || now.Sub(e.lastFetch) >= 5*time.Second
	e.mu.Unlock()

	if rundownID <= 0 || apiBase == "" || token == "" || (!due && !changed) {
		return
	}
	e.fetchMarkers(rundownID, apiBase, token, now)
}

type backendMarkerWire struct {
	ID           int      `json:"id"`
	Name         string   `json:"name"`
	TriggerType  string   `json:"triggerType"`
	TimecodeSec  *float64 `json:"timecodeSec"`
	SegmentID    *int     `json:"segmentId"`
	Layer        int      `json:"layer"`
	Clip         int      `json:"clip"`
	Value        float64  `json:"value"`
	OscAddress   *string  `json:"oscAddress"`
	Enabled      bool     `json:"enabled"`
}

func (e *resolumeEngine) fetchMarkers(rundownID int, apiBase, token string, now time.Time) {
	url := fmt.Sprintf("%s/rundowns/%d/resolume-markers?enabledOnly=true", strings.TrimRight(apiBase, "/"), rundownID)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	client := e.httpClient
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		e.mu.Lock()
		e.lastFetch = now
		e.mu.Unlock()
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		e.mu.Lock()
		e.lastFetch = now
		e.mu.Unlock()
		return
	}
	var wire []backendMarkerWire
	if json.Unmarshal(body, &wire) != nil {
		e.mu.Lock()
		e.lastFetch = now
		e.mu.Unlock()
		return
	}

	resolved := make([]resolvedMarker, 0, len(wire))
	for _, w := range wire {
		m := resolvedMarker{
			Key:         fmt.Sprintf("backend:%d", w.ID),
			Name:        w.Name,
			TriggerType: w.TriggerType,
			Layer:       w.Layer,
			Clip:        w.Clip,
			Value:       w.Value,
			Enabled:     w.Enabled,
		}
		if w.TimecodeSec != nil {
			m.TimecodeSec = *w.TimecodeSec
		}
		if w.SegmentID != nil {
			m.SegmentID = *w.SegmentID
		}
		if w.OscAddress != nil {
			m.OscAddress = *w.OscAddress
		}
		resolved = append(resolved, m)
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	// Only adopt if the rundown selection hasn't moved on meanwhile.
	if e.backendRundownID == rundownID {
		e.backendMarkers = resolved
		e.backendLoaded = true
	}
	e.lastFetch = now
}

// --- Engine-side session polling -------------------------------------------
//
// Auto triggers (segment-start and timecode markers) used to depend entirely
// on the frontend Showtime page pushing show position. When the operator's
// desktop was sitting on the Resolume page instead — which still primes the
// backend binding, enough for blackout/mute polling and manual test fires —
// no position sync ever arrived and automatic markers silently never fired.
// Once primed with a rundown + credentials, the engine now polls the session
// snapshot itself (1s) and feeds the same sync path, so auto triggers work
// from any page. Frontend pushes continue to work and simply agree.

type sessionSegmentWire struct {
	ID int `json:"id"`
}

type sessionSnapshotWire struct {
	ID            int                 `json:"id"`
	RundownID     int                 `json:"rundownId"`
	Status        string              `json:"status"`
	IsPaused      bool                `json:"isPaused"`
	Segment       *sessionSegmentWire `json:"segment"`
	StartedAt     string              `json:"startedAt"`
	PausedAt      *string             `json:"pausedAt"`
	TotalPauseSec float64             `json:"totalPauseSec"`
	ServerNow     string              `json:"serverNow"`
}

func (e *resolumeEngine) maybePollSession(now time.Time) {
	e.mu.Lock()
	rundownID := e.backendRundownID
	apiBase := e.apiBase
	token := e.accessToken
	gen := e.syncGen
	due := e.lastSessionPoll.IsZero() || now.Sub(e.lastSessionPoll) >= time.Second
	if rundownID > 0 && apiBase != "" && token != "" && due {
		e.lastSessionPoll = now
	}
	e.mu.Unlock()
	if rundownID <= 0 || apiBase == "" || token == "" || !due {
		return
	}
	e.pollSession(rundownID, apiBase, token, gen)
}

func (e *resolumeEngine) pollSession(rundownID int, apiBase, token string, gen uint64) {
	url := fmt.Sprintf("%s/rundowns/%d/session", strings.TrimRight(apiBase, "/"), rundownID)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	client := e.httpClient
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return
	}
	var snap sessionSnapshotWire
	if json.Unmarshal(body, &snap) != nil {
		return
	}

	segID := 0
	if snap.Segment != nil {
		segID = snap.Segment.ID
	}
	nowServer := time.Now()
	if snap.ServerNow != "" {
		if parsed, perr := time.Parse(time.RFC3339, snap.ServerNow); perr == nil {
			nowServer = parsed
		}
	}
	// Generation guard: a fresher sync (binding/segment/session change)
	// landing while this request was in flight makes this response
	// stale — drop it instead of rolling the engine back.
	if !e.syncIfGen(gen, ShowSync{
		SessionID:   snap.ID,
		PositionSec: showElapsedSecEngine(snap, nowServer),
		Running:     snap.Status == "running",
		Paused:      snap.IsPaused,
		RundownID:   rundownID,
		SegmentID:   segID,
		APIBase:     apiBase,
		AccessToken: token,
	}, time.Now()) {
		e.debugLog("STALE-POLL-DROP rundown=%d seg=%d", rundownID, segID)
	}
}

// showElapsedSecEngine mirrors the frontend's showElapsedSec: seconds since
// session start excluding accumulated and ongoing pauses.
func showElapsedSecEngine(s sessionSnapshotWire, nowServer time.Time) float64 {
	if s.StartedAt == "" {
		return 0
	}
	started, err := time.Parse(time.RFC3339, s.StartedAt)
	if err != nil {
		return 0
	}
	elapsed := nowServer.Sub(started).Seconds() - s.TotalPauseSec
	if s.IsPaused && s.PausedAt != nil && strings.TrimSpace(*s.PausedAt) != "" {
		if pausedAt, perr := time.Parse(time.RFC3339, *s.PausedAt); perr == nil {
			elapsed -= nowServer.Sub(pausedAt).Seconds()
		}
	}
	if elapsed < 0 || math.IsNaN(elapsed) {
		return 0
	}
	return elapsed
}

func (e *resolumeEngine) resolvedMarkersLocked() []resolvedMarker {
	if e.backendLoaded {
		return e.backendMarkers
	}
	out := make([]resolvedMarker, 0, len(e.mappings))
	for _, m := range e.mappings {
		out = append(out, resolvedMarker{
			Key:         m.ID,
			Name:        m.Name,
			TriggerType: "timecode",
			TimecodeSec: m.TimecodeSec,
			Layer:       m.Layer,
			Clip:        m.Clip,
			Value:       m.Value,
			OscAddress:  m.OscAddress,
			Enabled:     m.Enabled,
		})
	}
	return out
}

// syncAs is the local-edition debug-traced sync entry: every sync source
// (engine self-poll, frontend push) is logged with its origin so segment
// trigger issues can be traced in resolume-debug.log.
//
// Authority model: the engine's own REST poll ("poll") is the SOLE
// authority for session/segment — the frontend socket snapshot can lag
// the backend by many seconds (measured 7–16s in the field), so frontend
// pushes ("frontend") have SegmentID/SessionID zeroed and only carry
// binding credentials, rundown selection, position and running/paused.
func (e *resolumeEngine) syncAs(source string, s ShowSync, now time.Time) {
	e.debugLog("SYNC[%s] session=%d rundown=%d seg=%d pos=%.1f running=%v paused=%v", source, s.SessionID, s.RundownID, s.SegmentID, s.PositionSec, s.Running, s.Paused)
	if source == "frontend" {
		s.SegmentID = 0
		s.SessionID = 0
	}
	e.sync(s, now)
}

func (e *resolumeEngine) debugLog(format string, args ...any) {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		return
	}
	path := filepath.Join(dir, "JSHOWMANAGEMENT", "resolume-debug.log")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s %s\n", time.Now().Format(time.RFC3339), fmt.Sprintf(format, args...))
}

func (e *resolumeEngine) sync(s ShowSync, now time.Time) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.syncLocked(s, now)
}

// syncIfGen applies a poll response only when no fresher sync changed
// the binding/segment/session since the poll was dispatched. Returns
// false when the response was stale and dropped.
func (e *resolumeEngine) syncIfGen(gen uint64, s ShowSync, now time.Time) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.syncGen != gen {
		return false
	}
	e.syncLocked(s, now)
	return true
}

// syncLocked is sync's body; caller must hold e.mu.
func (e *resolumeEngine) syncLocked(s ShowSync, now time.Time) {
	// SessionID 0 means "no session known" (e.g. a heartbeat cleanup or a
	// backend prime before any show sync) — it must never wipe counters
	// accumulated by the real session.
	if s.SessionID != 0 && e.sessionID != 0 && s.SessionID != e.sessionID {
		e.fired = map[string]bool{}
		e.firedCount = 0
		e.lastFired = nil
		e.lastSegFiredID = 0
		e.prevSegmentID = 0
		e.lastSegmentChangeAt = time.Time{}
		e.syncGen++
	}
	if s.SessionID != 0 {
		e.sessionID = s.SessionID
	}
	if s.PositionSec < 0 || math.IsNaN(s.PositionSec) {
		s.PositionSec = 0
	}
	e.lastPosition = s.PositionSec
	e.lastSync = now
	e.hasSync = true
	e.running = s.Running
	e.paused = s.Paused

	if s.RundownID > 0 && s.RundownID != e.backendRundownID {
		e.backendRundownID = s.RundownID
		e.backendLoaded = false
		e.backendMarkers = nil
		e.lastFetch = time.Time{}
		e.prevSegmentID = 0
		e.lastSegmentChangeAt = time.Time{}
		e.syncGen++
	}
	if strings.TrimSpace(s.APIBase) != "" {
		e.apiBase = strings.TrimRight(s.APIBase, "/")
	}
	if s.AccessToken != "" {
		e.accessToken = s.AccessToken
	}
	if s.SegmentID > 0 && s.SegmentID != e.segmentID {
		// Anti-flap: an instant A->B->A re-entry within 750ms of the last
		// accepted change is a sync transient — keep the current segment
		// (and its already-fired markers) instead of rolling back.
		flap := e.prevSegmentID != 0 && s.SegmentID == e.prevSegmentID &&
			!e.lastSegmentChangeAt.IsZero() && now.Sub(e.lastSegmentChangeAt) < 750*time.Millisecond
		if !flap {
			e.prevSegmentID = e.segmentID
			e.segmentID = s.SegmentID
			e.lastSegmentChangeAt = now
			e.segmentChanged = true
			e.syncGen++
		} else {
			e.debugLog("FLAP-SUPPRESS seg=%d (keep %d)", s.SegmentID, e.segmentID)
		}
	}
}

func (e *resolumeEngine) estimatedLocked(now time.Time) float64 {
	if !e.hasSync {
		return 0
	}
	if !e.running || e.paused {
		return e.lastPosition
	}
	est := e.lastPosition + now.Sub(e.lastSync).Seconds()
	if est < e.lastPosition {
		return e.lastPosition
	}
	return est
}

func (e *resolumeEngine) fireLocked(m resolvedMarker, now time.Time) {
	addr := m.address()
	if err := e.sender.Send(addr, m.Value, e.settings.Host, e.settings.Port); err != nil {
		return
	}
	e.firedCount++
	ev := FiredEvent{
		MappingID:   m.Key,
		Name:        m.Name,
		Address:     addr,
		Value:       m.Value,
		TimecodeSec: m.TimecodeSec,
		At:          now.Format(time.RFC3339),
	}
	e.lastFired = &ev
}

func (e *resolumeEngine) tick(now time.Time) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if !e.hasSync {
		return
	}
	markers := e.resolvedMarkersLocked()

	// Segment-start markers fire on segment entry (also while paused, since
	// the stage visually changed), once per entry — re-entering a segment
	// via BACK fires again. The flag is only consumed once the show is
	// actually running, so an entry observed during a paused/not-running
	// transient still fires when the show starts.
	if e.segmentChanged && e.running && e.segmentID > 0 {
		e.segmentChanged = false
		if e.segmentID != e.lastSegFiredID {
			for _, m := range markers {
				if !m.Enabled || m.TriggerType != "segment_start" || m.SegmentID != e.segmentID {
					continue
				}
				e.fireLocked(m, now)
			}
			e.lastSegFiredID = e.segmentID
		}
	}

	if !e.running || e.paused {
		e.lastSync = now
		return
	}
	prev := e.lastPosition
	estimated := e.estimatedLocked(now)

	for _, m := range markers {
		if !m.Enabled || (m.TriggerType != "" && m.TriggerType != "timecode") {
			continue
		}
		key := fmt.Sprintf("%d:%s", e.sessionID, m.Key)
		if e.fired[key] {
			continue
		}
		if prev < m.TimecodeSec && m.TimecodeSec <= estimated {
			if err := e.sender.Send(m.address(), m.Value, e.settings.Host, e.settings.Port); err != nil {
				// One attempt per crossing: prev advances past the timecode
				// below regardless, so a dead network cannot spam-fire.
				continue
			}
			e.fired[key] = true
			e.firedCount++
			ev := FiredEvent{
				MappingID:   m.Key,
				Name:        m.Name,
				Address:     m.address(),
				Value:       m.Value,
				TimecodeSec: m.TimecodeSec,
				At:          now.Format(time.RFC3339),
			}
			e.lastFired = &ev
		}
	}
	e.lastPosition = estimated
	e.lastSync = now
}

func (e *resolumeEngine) status() ResolumeStatus {
	e.mu.Lock()
	defer e.mu.Unlock()
	st := ResolumeStatus{
		Running:     e.running,
		Paused:      e.paused,
		SessionID:   e.sessionID,
		RundownID:   e.backendRundownID,
		SegmentID:   e.segmentID,
		PositionSec: e.estimatedLocked(time.Now()),
		FiredCount:  e.firedCount,
		LastFired:   e.lastFired,
	}
	return st
}

// --- Composition state (blackout / master mute) -------------------------------
//
// Arena has no dedicated blackout/mute OSC addresses. Blackout is modeled
// as composition opacity (0 = black, restore previous opacity) and master
// mute as composition volume (0 = silent, restore previous volume). State
// is discovered by polling the parameters with "?" queries and by OSC
// output feedback; desired values commanded by the show manager are
// executed here and reported back so every manager screen recolors live.

func oscFloatArg(v interface{}) (float64, bool) {
	switch n := v.(type) {
	case float32:
		return float64(n), true
	case float64:
		return n, true
	case int32:
		return float64(n), true
	case int64:
		return float64(n), true
	case int:
		return float64(n), true
	}
	return 0, false
}

func (e *resolumeEngine) runFeedbackListener() {
	e.mu.Lock()
	port := e.settings.FeedbackPort
	if port <= 0 {
		port = defaultFeedbackPort
	}
	e.feedbackStarted = true
	e.mu.Unlock()

	dispatcher := osc.NewStandardDispatcher()
	dispatcher.AddMsgHandler(oscCompositionOpacity, osc.HandlerFunc(func(msg *osc.Message) {
		if v, ok := oscFloatArg(msg.Arguments[0]); ok {
			e.onCompositionSample(oscCompositionOpacity, v)
		}
	}))
	dispatcher.AddMsgHandler(oscCompositionVolume, osc.HandlerFunc(func(msg *osc.Message) {
		if v, ok := oscFloatArg(msg.Arguments[0]); ok {
			e.onCompositionSample(oscCompositionVolume, v)
		}
	}))
	server := &osc.Server{Addr: fmt.Sprintf(":%d", port), Dispatcher: dispatcher}
	e.mu.Lock()
	e.feedbackServer = server
	e.mu.Unlock()
	_ = server.ListenAndServe()
}

func (e *resolumeEngine) restartFeedbackListener() {
	e.mu.Lock()
	started := e.feedbackStarted
	server := e.feedbackServer
	e.feedbackServer = nil
	e.mu.Unlock()
	if !started {
		return
	}
	if server != nil {
		_ = server.CloseConnection()
	}
	time.Sleep(150 * time.Millisecond)
	go e.runFeedbackListener()
}

func (e *resolumeEngine) onCompositionSample(address string, value float64) {
	e.mu.Lock()
	switch address {
	case oscCompositionOpacity:
		v := value
		e.compOpacity = &v
		if v > 0.001 {
			e.prevOpacity = v
		}
	case oscCompositionVolume:
		v := value
		e.compVolume = &v
		if v > 0.001 {
			e.prevVolume = v
		}
	default:
		e.mu.Unlock()
		return
	}
	e.mu.Unlock()
	e.reportStateAsync()
}

// knownStateLocked derives blackout/mute from the latest samples (nil = unknown).
func (e *resolumeEngine) knownStateLocked() (blackout *bool, masterMute *bool) {
	if e.compOpacity != nil {
		b := *e.compOpacity <= 0.001
		blackout = &b
	}
	if e.compVolume != nil {
		m := *e.compVolume <= 0.001
		masterMute = &m
	}
	return blackout, masterMute
}

type resolumeStateWire struct {
	Blackout          *bool `json:"blackout"`
	MasterMute        *bool `json:"masterMute"`
	DesiredBlackout   *bool `json:"desiredBlackout"`
	DesiredMasterMute *bool `json:"desiredMasterMute"`
}

func boolKey(b *bool) string {
	if b == nil {
		return "nil"
	}
	if *b {
		return "true"
	}
	return "false"
}

func (e *resolumeEngine) reportStateAsync() {
	e.reportState(false)
}

// reportState posts the known composition state to the backend. Forced
// reports (the periodic sync cycle) double as a desktop heartbeat so the
// manager UI can tell whether an engine is actually bound and alive.
func (e *resolumeEngine) reportState(force bool) {
	e.mu.Lock()
	rundownID := e.backendRundownID
	apiBase := e.apiBase
	token := e.accessToken
	blackout, masterMute := e.knownStateLocked()
	e.mu.Unlock()
	if rundownID <= 0 || apiBase == "" || token == "" {
		return
	}
	if blackout == nil && masterMute == nil {
		return
	}
	key := boolKey(blackout) + "|" + boolKey(masterMute)
	e.mu.Lock()
	if !force && e.lastReportedState == key {
		e.mu.Unlock()
		return
	}
	e.lastReportedState = key
	e.mu.Unlock()

	go func() {
		payload := struct {
			Blackout   *bool `json:"blackout,omitempty"`
			MasterMute *bool `json:"masterMute,omitempty"`
		}{Blackout: blackout, MasterMute: masterMute}
		raw, err := json.Marshal(payload)
		if err != nil {
			return
		}
		url := fmt.Sprintf("%s/rundowns/%d/resolume-state", strings.TrimRight(apiBase, "/"), rundownID)
		req, err := http.NewRequest(http.MethodPost, url, bytesReader(raw))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		client := e.httpClient
		if client == nil {
			client = &http.Client{Timeout: 5 * time.Second}
		}
		resp, err := client.Do(req)
		if err == nil {
			resp.Body.Close()
		}
	}()
}

func bytesReader(b []byte) io.Reader {
	return strings.NewReader(string(b))
}

func (e *resolumeEngine) maybeSyncComposition(now time.Time) {
	e.mu.Lock()
	rundownID := e.backendRundownID
	apiBase := e.apiBase
	token := e.accessToken
	due := e.lastCompPoll.IsZero() || now.Sub(e.lastCompPoll) >= 2*time.Second
	if rundownID > 0 && apiBase != "" && token != "" && due {
		e.lastCompPoll = now
	}
	e.mu.Unlock()
	if rundownID <= 0 || apiBase == "" || token == "" || !due {
		return
	}
	e.syncComposition(rundownID, apiBase, token)
}

func (e *resolumeEngine) syncComposition(rundownID int, apiBase, token string) {
	e.executeDesired(rundownID, apiBase, token)
	e.queryComposition()
	e.reportState(true)
}

func (e *resolumeEngine) executeDesired(rundownID int, apiBase, token string) {
	url := fmt.Sprintf("%s/rundowns/%d/resolume-state", strings.TrimRight(apiBase, "/"), rundownID)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	client := e.httpClient
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return
	}
	var wire resolumeStateWire
	if json.Unmarshal(body, &wire) != nil {
		return
	}

	e.mu.Lock()
	settings := e.settings
	blackoutKnown, muteKnown := e.knownStateLocked()
	prevOpacity, prevVolume := e.prevOpacity, e.prevVolume
	e.mu.Unlock()

	type send struct {
		addr  string
		value float64
	}
	var sends []send
	if wire.DesiredBlackout != nil && (blackoutKnown == nil || *blackoutKnown != *wire.DesiredBlackout) {
		target := 0.0
		if !*wire.DesiredBlackout {
			target = prevOpacity
			if target <= 0.001 {
				target = 1
			}
		}
		sends = append(sends, send{oscCompositionOpacity, target})
	}
	if wire.DesiredMasterMute != nil && (muteKnown == nil || *muteKnown != *wire.DesiredMasterMute) {
		target := 0.0
		if !*wire.DesiredMasterMute {
			target = prevVolume
			if target <= 0.001 {
				target = 1
			}
		}
		sends = append(sends, send{oscCompositionVolume, target})
	}
	for _, s := range sends {
		if err := e.sender.Send(s.addr, s.value, settings.Host, settings.Port); err == nil {
			e.onCompositionSample(s.addr, s.value)
		}
	}
}

func (e *resolumeEngine) queryComposition() {
	e.mu.Lock()
	settings := e.settings
	e.mu.Unlock()
	client := osc.NewClient(settings.Host, settings.Port)
	for _, addr := range []string{oscCompositionOpacity, oscCompositionVolume} {
		msg := osc.NewMessage(addr)
		msg.Append("?")
		_ = client.Send(msg)
	}
}

// --- App bindings -------------------------------------------------------------

func (a *App) GetResolumeSettings() ResolumeSettings {
	a.resolume.mu.Lock()
	defer a.resolume.mu.Unlock()
	return a.resolume.settings
}

func (a *App) SaveResolumeSettings(s ResolumeSettings) error {
	s.Host = strings.TrimSpace(s.Host)
	if s.Host == "" {
		return fmt.Errorf("host Resolume tidak boleh kosong")
	}
	if s.Port < 1 || s.Port > 65535 {
		return fmt.Errorf("port harus 1–65535")
	}
	if s.FeedbackPort == 0 {
		s.FeedbackPort = defaultFeedbackPort
	}
	if s.FeedbackPort < 1 || s.FeedbackPort > 65535 {
		return fmt.Errorf("port feedback harus 1–65535")
	}
	a.resolume.mu.Lock()
	oldFeedbackPort := a.resolume.settings.FeedbackPort
	a.resolume.settings = s
	err := a.resolume.persistLocked()
	a.resolume.mu.Unlock()
	if err != nil {
		return err
	}
	if oldFeedbackPort != s.FeedbackPort {
		a.resolume.restartFeedbackListener()
	}
	return nil
}

func (a *App) ListClipMappings() []ClipMapping {
	a.resolume.mu.Lock()
	defer a.resolume.mu.Unlock()
	out := make([]ClipMapping, len(a.resolume.mappings))
	copy(out, a.resolume.mappings)
	return out
}

func (a *App) SaveClipMapping(m ClipMapping) (ClipMapping, error) {
	validated, err := validateMapping(m)
	if err != nil {
		return ClipMapping{}, err
	}
	a.resolume.mu.Lock()
	defer a.resolume.mu.Unlock()
	if validated.ID == "" {
		validated.ID = fmt.Sprintf("map-%d", time.Now().UnixNano())
	}
	found := false
	for i := range a.resolume.mappings {
		if a.resolume.mappings[i].ID == validated.ID {
			a.resolume.mappings[i] = validated
			found = true
			break
		}
	}
	if !found {
		a.resolume.mappings = append(a.resolume.mappings, validated)
	}
	sortMappings(a.resolume.mappings)
	if err := a.resolume.persistLocked(); err != nil {
		return ClipMapping{}, err
	}
	return validated, nil
}

func (a *App) DeleteClipMapping(id string) error {
	a.resolume.mu.Lock()
	defer a.resolume.mu.Unlock()
	kept := make([]ClipMapping, 0, len(a.resolume.mappings))
	for _, m := range a.resolume.mappings {
		if m.ID != id {
			kept = append(kept, m)
		}
	}
	a.resolume.mappings = kept
	return a.resolume.persistLocked()
}

func (a *App) TestTrigger(m ClipMapping) error {
	validated, err := validateMapping(m)
	if err != nil {
		return err
	}
	a.resolume.mu.Lock()
	settings := a.resolume.settings
	a.resolume.mu.Unlock()
	addr := addressFor(validated)
	if err := a.resolume.sender.Send(addr, validated.Value, settings.Host, settings.Port); err != nil {
		return err
	}
	// Manual test fires count toward the same session indicator as
	// automatic ones — the operator verifying a marker must see it move.
	a.resolume.mu.Lock()
	a.resolume.firedCount++
	a.resolume.lastFired = &FiredEvent{
		MappingID:   validated.ID,
		Name:        validated.Name,
		Address:     addr,
		Value:       validated.Value,
		TimecodeSec: validated.TimecodeSec,
		At:          time.Now().Format(time.RFC3339),
	}
	a.resolume.mu.Unlock()
	return nil
}

func (a *App) SyncShowPosition(s ShowSync) {
	// Frontend pushes never move segment/session (socket snapshot lags
	// REST); the engine poll is the sole segment authority.
	a.resolume.syncAs("frontend", s, time.Now())
}

func (a *App) GetResolumeStatus() ResolumeStatus {
	return a.resolume.status()
}

// primeBackend snapshots the current session fields under lock (reading
// them unlocked raced the engine tick) and re-syncs with the rundown +
// credentials needed to fetch backend markers.
func (e *resolumeEngine) primeBackend(rundownID int, apiBase string, accessToken string) {
	e.mu.Lock()
	// Prime guard: while a show is live on the bound rundown, a prime
	// for ANOTHER rundown (e.g. browsing the Resolume page) must not
	// hijack the binding — refresh credentials only. Pre-show primes
	// (not running) still rebind freely.
	if e.running && e.backendRundownID != 0 && rundownID != e.backendRundownID {
		if strings.TrimSpace(apiBase) != "" {
			e.apiBase = strings.TrimRight(apiBase, "/")
		}
		if accessToken != "" {
			e.accessToken = accessToken
		}
		e.mu.Unlock()
		return
	}
	sid, pos, running, paused, seg := e.sessionID, e.lastPosition, e.running, e.paused, e.segmentID
	e.mu.Unlock()
	e.sync(ShowSync{
		SessionID:   sid,
		PositionSec: pos,
		Running:     running,
		Paused:      paused,
		RundownID:   rundownID,
		SegmentID:   seg,
		APIBase:     apiBase,
		AccessToken: accessToken,
	}, time.Now())
}

// SetResolumeBackend primes the engine with the rundown + credentials to
// fetch backend markers from (called by the frontend when a rundown is
// selected, and refreshed by every show-position heartbeat).
func (a *App) SetResolumeBackend(rundownID int, apiBase string, accessToken string) {
	a.resolume.primeBackend(rundownID, apiBase, accessToken)
}
