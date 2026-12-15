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
}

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
	settings  ResolumeSettings
	mappings  []ClipMapping
	sender    oscSender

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
	apiBase          string
	accessToken      string
	backendMarkers   []resolvedMarker
	backendLoaded    bool
	lastFetch        time.Time
	httpClient       *http.Client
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
		settings:   ResolumeSettings{Host: "127.0.0.1", Port: 7000},
		sender:     sender,
		fired:      map[string]bool{},
		httpClient: &http.Client{Timeout: 5 * time.Second},
	}
	e.load()
	return e
}

func (e *resolumeEngine) load() {
	data, err := os.ReadFile(e.storePath)
	if err != nil {
		return
	}
	var store resolumeStore
	if json.Unmarshal(data, &store) != nil {
		return
	}
	if store.Settings.Host != "" && store.Settings.Port > 0 {
		e.settings = store.Settings
	}
	if store.Mappings != nil {
		e.mappings = store.Mappings
	}
	sortMappings(e.mappings)
}

func (e *resolumeEngine) persistLocked() error {
	if err := os.MkdirAll(filepath.Dir(e.storePath), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(resolumeStore{Settings: e.settings, Mappings: e.mappings}, "", "  ")
	if err != nil {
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
	e.maybeFetchMarkers(now)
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

func (e *resolumeEngine) sync(s ShowSync, now time.Time) {
	e.mu.Lock()
	defer e.mu.Unlock()
	// SessionID 0 means "no session known" (e.g. a heartbeat cleanup or a
	// backend prime before any show sync) — it must never wipe counters
	// accumulated by the real session.
	if s.SessionID != 0 && e.sessionID != 0 && s.SessionID != e.sessionID {
		e.fired = map[string]bool{}
		e.firedCount = 0
		e.lastFired = nil
		e.lastSegFiredID = 0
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
	}
	if strings.TrimSpace(s.APIBase) != "" {
		e.apiBase = strings.TrimRight(s.APIBase, "/")
	}
	if s.AccessToken != "" {
		e.accessToken = s.AccessToken
	}
	if s.SegmentID > 0 && s.SegmentID != e.segmentID {
		e.segmentID = s.SegmentID
		e.segmentChanged = true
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
	a.resolume.mu.Lock()
	defer a.resolume.mu.Unlock()
	a.resolume.settings = s
	return a.resolume.persistLocked()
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
	a.resolume.sync(s, time.Now())
}

func (a *App) GetResolumeStatus() ResolumeStatus {
	return a.resolume.status()
}

// primeBackend snapshots the current session fields under lock (reading
// them unlocked raced the engine tick) and re-syncs with the rundown +
// credentials needed to fetch backend markers.
func (e *resolumeEngine) primeBackend(rundownID int, apiBase string, accessToken string) {
	e.mu.Lock()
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
