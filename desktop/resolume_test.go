package main

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fakeSender struct {
	calls []struct {
		addr  string
		value float64
		host  string
		port  int
	}
}

func (f *fakeSender) Send(address string, value float64, host string, port int) error {
	f.calls = append(f.calls, struct {
		addr  string
		value float64
		host  string
		port  int
	}{address, value, host, port})
	return nil
}

func testEngine(t *testing.T, sender oscSender) *resolumeEngine {
	t.Helper()
	return newResolumeEngine(filepath.Join(t.TempDir(), "resolume.json"), sender)
}

func TestAddressForResolumeClip(t *testing.T) {
	m := ClipMapping{Layer: 2, Clip: 3}
	want := "/composition/layers/2/clips/3/connect"
	if got := addressFor(m); got != want {
		t.Fatalf("addressFor = %q, want %q", got, want)
	}
	m.OscAddress = "/composition/layers/1/video/opacity"
	if got := addressFor(m); got != "/composition/layers/1/video/opacity" {
		t.Fatalf("override address = %q", got)
	}
}

func TestEngineFiresOnceAtTimecode(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	e.mappings = []ClipMapping{
		{ID: "a", TimecodeSec: 5, Layer: 1, Clip: 2, Value: 1, Enabled: true},
		{ID: "b", TimecodeSec: 10, Layer: 3, Clip: 1, Value: 1, Enabled: true},
		{ID: "off", TimecodeSec: 7, Layer: 9, Clip: 9, Value: 1, Enabled: false},
	}
	t0 := time.Now()
	e.sync(ShowSync{SessionID: 42, PositionSec: 0, Running: true}, t0)

	e.tick(t0.Add(4 * time.Second))
	if len(sender.calls) != 0 {
		t.Fatalf("before first timecode: %d calls, want 0", len(sender.calls))
	}
	e.tick(t0.Add(6 * time.Second))
	if len(sender.calls) != 1 || sender.calls[0].addr != "/composition/layers/1/clips/2/connect" {
		t.Fatalf("at 6s: calls=%v", sender.calls)
	}
	// Disabled mapping at 7s must not fire; replay at same position must not refire.
	e.tick(t0.Add(11 * time.Second))
	if len(sender.calls) != 2 {
		t.Fatalf("at 11s: %d calls, want 2 (a and b, not off)", len(sender.calls))
	}
	e.tick(t0.Add(30 * time.Second))
	if len(sender.calls) != 2 {
		t.Fatalf("later tick refired: %d calls", len(sender.calls))
	}
}

func TestEnginePauseFreezesAndNewSessionResets(t *testing.T) {
	sender := &fakeSender{}
	e := testEngine(t, sender)
	e.mappings = []ClipMapping{{ID: "a", TimecodeSec: 5, Layer: 1, Clip: 1, Value: 1, Enabled: true}}
	t0 := time.Now()

	e.sync(ShowSync{SessionID: 1, PositionSec: 0, Running: true}, t0)
	// Paused at position 4 for a long wall-clock time: must not cross 5.
	e.sync(ShowSync{SessionID: 1, PositionSec: 4, Running: true, Paused: true}, t0.Add(4*time.Second))
	e.tick(t0.Add(60 * time.Second))
	if len(sender.calls) != 0 {
		t.Fatalf("paused engine fired: %v", sender.calls)
	}
	// Resume: position advances from 4, crossing 5 fires once.
	e.sync(ShowSync{SessionID: 1, PositionSec: 4, Running: true}, t0.Add(60*time.Second))
	e.tick(t0.Add(62 * time.Second))
	if len(sender.calls) != 1 {
		t.Fatalf("after resume: %d calls, want 1", len(sender.calls))
	}
	// New session resets fired flags.
	e.sync(ShowSync{SessionID: 2, PositionSec: 0, Running: true}, t0.Add(70*time.Second))
	e.tick(t0.Add(76 * time.Second))
	if len(sender.calls) != 2 {
		t.Fatalf("new session: %d calls, want 2", len(sender.calls))
	}
}

func TestEnginePersistsMappings(t *testing.T) {
	path := filepath.Join(t.TempDir(), "resolume.json")
	e := newResolumeEngine(path, &fakeSender{})
	e.mu.Lock()
	e.settings = ResolumeSettings{Host: "192.168.1.50", Port: 7001}
	e.mappings = []ClipMapping{{ID: "x", TimecodeSec: 12.5, Layer: 4, Clip: 2, Value: 1, Enabled: true}}
	if err := e.persistLocked(); err != nil {
		t.Fatal(err)
	}
	e.mu.Unlock()

	e2 := newResolumeEngine(path, &fakeSender{})
	if e2.settings.Host != "192.168.1.50" || e2.settings.Port != 7001 {
		t.Fatalf("settings not persisted: %+v", e2.settings)
	}
	if len(e2.mappings) != 1 || e2.mappings[0].TimecodeSec != 12.5 {
		t.Fatalf("mappings not persisted: %+v", e2.mappings)
	}
}

func TestValidateMapping(t *testing.T) {
	if _, err := validateMapping(ClipMapping{TimecodeSec: -1, Layer: 1, Clip: 1}); err == nil {
		t.Fatal("negative timecode accepted")
	}
	if _, err := validateMapping(ClipMapping{TimecodeSec: 1, Layer: 0, Clip: 1}); err == nil {
		t.Fatal("layer 0 accepted")
	}
	if _, err := validateMapping(ClipMapping{TimecodeSec: 1, OscAddress: "no-slash"}); err == nil {
		t.Fatal("address without slash accepted")
	}
	if _, err := validateMapping(ClipMapping{TimecodeSec: 1, Layer: 1, Clip: 1, Value: 1}); err != nil {
		t.Fatalf("valid mapping rejected: %v", err)
	}
}

func TestUDPSenderDeliversOscPacket(t *testing.T) {
	conn, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	port := conn.LocalAddr().(*net.UDPAddr).Port

	sender := udpOscSender{}
	if err := sender.Send("/composition/layers/1/clips/2/connect", 1, "127.0.0.1", port); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	buf := make([]byte, 2048)
	n, _, err := conn.ReadFrom(buf)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(buf[:n]), "/composition/layers/1/clips/2/connect") {
		t.Fatalf("packet missing address: %q", string(buf[:n]))
	}
}

func TestExecuteDesiredBlackoutAndMute(t *testing.T) {
	desired := `{"blackout":false,"masterMute":false,"desiredBlackout":true,"desiredMasterMute":true,"pending":true,"updatedAt":null}`
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, desired)
	}))
	defer backend.Close()

	sender := &fakeSender{}
	e := testEngine(t, sender)
	// Arena currently: opacity 0.8 (not blacked out), volume 0.6 (not muted).
	e.onCompositionSample(oscCompositionOpacity, 0.8)
	e.onCompositionSample(oscCompositionVolume, 0.6)

	e.executeDesired(9, backend.URL, "tok")
	if len(sender.calls) != 2 {
		t.Fatalf("expected 2 OSC sends (blackout+mute), got %+v", sender.calls)
	}
	if sender.calls[0].addr != oscCompositionOpacity || sender.calls[0].value != 0 {
		t.Fatalf("blackout send = %+v, want opacity 0", sender.calls[0])
	}
	if sender.calls[1].addr != oscCompositionVolume || sender.calls[1].value != 0 {
		t.Fatalf("mute send = %+v, want volume 0", sender.calls[1])
	}

	// Manager turns both back off: previous opacity/volume must be restored.
	desired = `{"blackout":true,"masterMute":true,"desiredBlackout":false,"desiredMasterMute":false,"pending":true,"updatedAt":null}`
	sender.calls = nil
	e.executeDesired(9, backend.URL, "tok")
	if len(sender.calls) != 2 {
		t.Fatalf("expected 2 restore sends, got %+v", sender.calls)
	}
	if sender.calls[0].value != 0.8 {
		t.Fatalf("opacity restore = %v, want previous 0.8", sender.calls[0].value)
	}
	if sender.calls[1].value != 0.6 {
		t.Fatalf("volume restore = %v, want previous 0.6", sender.calls[1].value)
	}

	// Already in the desired state: no further sends.
	sender.calls = nil
	e.executeDesired(9, backend.URL, "tok")
	if len(sender.calls) != 0 {
		t.Fatalf("no-op desired state sent OSC: %+v", sender.calls)
	}
}
