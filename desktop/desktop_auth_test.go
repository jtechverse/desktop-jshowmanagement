package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestDesktopCallbackExchangesCodeAndPersistsSession(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/auth/desktop/exchange":
			if r.Header.Get("Content-Type") != "application/json" {
				t.Errorf("content-type=%q", r.Header.Get("Content-Type"))
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Set-Cookie", "jsm_refresh=cookie-one; HttpOnly; Path=/api/auth")
			fmt.Fprint(w, `{"user":{"id":9,"email":"google.user@test.dev"},"accessToken":"acc-1"}`)
		case "/api/auth/refresh":
			if !strings.Contains(r.Header.Get("Cookie"), "jsm_refresh=cookie-one") {
				t.Errorf("refresh cookie=%q", r.Header.Get("Cookie"))
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Set-Cookie", "jsm_refresh=cookie-two; HttpOnly; Path=/api/auth")
			fmt.Fprint(w, `{"user":{"id":9,"email":"google.user@test.dev"},"accessToken":"acc-2"}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer backend.Close()

	m := newDesktopAuthManager()
	m.sessionPath = filepath.Join(t.TempDir(), "desktop-session.json")
	m.apiBase = backend.URL + "/api"
	app := &App{desktopAuth: m}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/auth/callback?code=one-time-code", nil)
	app.handleDesktopCallback(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("callback status=%d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "Login berhasil") {
		t.Fatalf("callback body missing success text: %s", rec.Body.String())
	}
	data, err := os.ReadFile(m.sessionPath)
	if err != nil {
		t.Fatalf("session not persisted: %v", err)
	}
	if !strings.Contains(string(data), "dpapi:v1:") || strings.Contains(string(data), "cookie-one") {
		t.Fatalf("persisted session should be DPAPI-encrypted, got: %s", data)
	}

	restored, err := app.RestoreDesktopSession(backend.URL + "/api")
	if err != nil {
		t.Fatal(err)
	}
	if restored == nil || restored["accessToken"] != "acc-2" {
		t.Fatalf("restore=%v", restored)
	}
	data, _ = os.ReadFile(m.sessionPath)
	if !strings.Contains(string(data), "dpapi:v1:") || strings.Contains(string(data), "cookie-two") {
		t.Fatalf("rotated cookie should be persisted DPAPI-encrypted, got: %s", data)
	}
}

func TestDesktopEmailLoginPersistsSessionAndLogoutClears(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/auth/login":
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Set-Cookie", "jsm_refresh=email-cookie; HttpOnly; Path=/api/auth")
			fmt.Fprint(w, `{"user":{"id":3,"email":"mail@test.dev"},"accessToken":"mail-acc-1"}`)
		case "/api/auth/refresh":
			if !strings.Contains(r.Header.Get("Cookie"), "jsm_refresh=email-cookie") {
				t.Errorf("refresh cookie=%q", r.Header.Get("Cookie"))
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Set-Cookie", "jsm_refresh=email-cookie-2; HttpOnly; Path=/api/auth")
			fmt.Fprint(w, `{"user":{"id":3,"email":"mail@test.dev"},"accessToken":"mail-acc-2"}`)
		case "/api/auth/logout":
			if !strings.Contains(r.Header.Get("Cookie"), "email-cookie-2") {
				t.Errorf("logout cookie=%q", r.Header.Get("Cookie"))
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			http.NotFound(w, r)
		}
	}))
	defer backend.Close()

	m := newDesktopAuthManager()
	m.sessionPath = filepath.Join(t.TempDir(), "desktop-session.json")
	app := &App{desktopAuth: m}

	got, err := app.DesktopLogin("mail@test.dev", "password1234", backend.URL+"/api")
	if err != nil {
		t.Fatal(err)
	}
	if got["accessToken"] != "mail-acc-1" {
		t.Fatalf("login=%v", got)
	}
	data, err := os.ReadFile(m.sessionPath)
	if err != nil {
		t.Fatalf("session file after email login: %v", err)
	}
	if !strings.Contains(string(data), "dpapi:v1:") || strings.Contains(string(data), "email-cookie") && strings.Contains(string(data), "jsm_refresh=email-cookie") {
		t.Fatalf("persisted session should be DPAPI-encrypted, got: %s", data)
	}

	restored, err := app.RestoreDesktopSession(backend.URL + "/api")
	if err != nil {
		t.Fatal(err)
	}
	if restored == nil || restored["accessToken"] != "mail-acc-2" {
		t.Fatalf("restore=%v", restored)
	}

	if err := app.DesktopLogout(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(m.sessionPath); !os.IsNotExist(err) {
		t.Fatalf("session file should be removed after logout, stat err=%v", err)
	}
}

func TestRestoreDesktopSessionSingleFlight(t *testing.T) {
	var refreshHits atomic.Int32
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/auth/refresh" {
			http.NotFound(w, r)
			return
		}
		refreshHits.Add(1)
		time.Sleep(120 * time.Millisecond)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Set-Cookie", "jsm_refresh=cookie-two; HttpOnly; Path=/api/auth")
		fmt.Fprint(w, `{"user":{"id":9,"email":"google.user@test.dev"},"accessToken":"acc-2"}`)
	}))
	defer backend.Close()

	m := newDesktopAuthManager()
	m.sessionPath = filepath.Join(t.TempDir(), "desktop-session.json")
	m.persistSessionLocked("jsm_refresh=cookie-one", backend.URL+"/api")
	app := &App{desktopAuth: m}

	// Boot restore racing interceptor refreshes: one backend call total.
	const callers = 5
	start := make(chan struct{})
	results := make([]map[string]any, callers)
	errs := make([]error, callers)
	var wg sync.WaitGroup
	for i := 0; i < callers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			results[i], errs[i] = app.RestoreDesktopSession(backend.URL + "/api")
		}(i)
	}
	close(start)
	wg.Wait()

	if got := refreshHits.Load(); got != 1 {
		t.Fatalf("concurrent restores must single-flight to 1 backend refresh, got %d", got)
	}
	for i := 0; i < callers; i++ {
		if errs[i] != nil || results[i] == nil || results[i]["accessToken"] != "acc-2" {
			t.Fatalf("caller %d result=%v err=%v", i, results[i], errs[i])
		}
	}
}

func TestRestoreDesktopSessionRetriesWhenFileCookieRotated(t *testing.T) {
	var srvURL string
	var m *desktopAuthManager
	var first atomic.Bool
	first.Store(true)
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/auth/refresh" {
			http.NotFound(w, r)
			return
		}
		cookie := r.Header.Get("Cookie")
		if first.CompareAndSwap(true, false) {
			// Simulate another instance rotating the shared session file
			// while our refresh was in flight, then reject the stale cookie.
			m.persistSessionLocked("jsm_refresh=cookie-two", srvURL+"/api")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if !strings.Contains(cookie, "jsm_refresh=cookie-two") {
			t.Errorf("retry must present the rotated file cookie, got %q", cookie)
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Set-Cookie", "jsm_refresh=cookie-three; HttpOnly; Path=/api/auth")
		fmt.Fprint(w, `{"user":{"id":9,"email":"google.user@test.dev"},"accessToken":"acc-3"}`)
	}))
	defer backend.Close()
	srvURL = backend.URL

	m = newDesktopAuthManager()
	m.sessionPath = filepath.Join(t.TempDir(), "desktop-session.json")
	m.persistSessionLocked("jsm_refresh=cookie-one", srvURL+"/api")
	app := &App{desktopAuth: m}

	restored, err := app.RestoreDesktopSession(backend.URL + "/api")
	if err != nil {
		t.Fatal(err)
	}
	if restored == nil || restored["accessToken"] != "acc-3" {
		t.Fatalf("retry with rotated cookie must succeed, got %v", restored)
	}
	if _, err := os.Stat(m.sessionPath); err != nil {
		t.Fatalf("session file must survive a rotated-cookie retry: %v", err)
	}
}

func TestRestoreDesktopSessionIgnoresOtherServerSession(t *testing.T) {
	var refreshHits atomic.Int32
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		refreshHits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"user":{"id":9,"email":"google.user@test.dev"},"accessToken":"acc-2"}`)
	}))
	defer backend.Close()

	m := newDesktopAuthManager()
	m.sessionPath = filepath.Join(t.TempDir(), "desktop-session.json")
	// Session belongs to production, but the app currently points at a local server.
	m.persistSessionLocked("jsm_refresh=prod-cookie", "https://api.jshow.my.id/api")
	app := &App{desktopAuth: m}

	restored, err := app.RestoreDesktopSession(backend.URL + "/api")
	if err != nil {
		t.Fatal(err)
	}
	if restored != nil {
		t.Fatalf("other-server session must not restore, got %v", restored)
	}
	if refreshHits.Load() != 0 {
		t.Fatalf("no refresh may be attempted against the wrong server, hits=%d", refreshHits.Load())
	}
	if _, err := os.Stat(m.sessionPath); err != nil {
		t.Fatalf("other-server session file must be left untouched: %v", err)
	}
}

func TestRestoreDesktopSessionFollowsLocalServerIPChange(t *testing.T) {
	// The server moved to a new address (second httptest server stands in
	// for the new LAN IP): the stored cookie must be presented to the NEW
	// address and the session re-persisted there.
	newServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/auth/refresh" {
			http.NotFound(w, r)
			return
		}
		if !strings.Contains(r.Header.Get("Cookie"), "jsm_refresh=cookie-one") {
			t.Errorf("refresh must present the stored cookie, got %q", r.Header.Get("Cookie"))
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Set-Cookie", "jsm_refresh=cookie-two; HttpOnly; Path=/api/auth")
		fmt.Fprint(w, `{"user":{"id":9,"email":"google.user@test.dev"},"accessToken":"acc-2"}`)
	}))
	defer newServer.Close()

	m := newDesktopAuthManager()
	m.sessionPath = filepath.Join(t.TempDir(), "desktop-session.json")
	// Saved session points at the OLD address (another loopback port).
	m.persistSessionLocked("jsm_refresh=cookie-one", "http://127.0.0.1:4311/api")
	app := &App{desktopAuth: m}

	restored, err := app.RestoreDesktopSession(newServer.URL + "/api")
	if err != nil {
		t.Fatal(err)
	}
	if restored == nil || restored["accessToken"] != "acc-2" {
		t.Fatalf("restore across local IP change = %v, want acc-2", restored)
	}
	saved, ok := m.loadSession()
	if !ok || saved.APIBase != newServer.URL+"/api" {
		t.Fatalf("session must be re-persisted at the new address, got %+v ok=%v", saved, ok)
	}
}

func TestDesktopCallbackMissingCode(t *testing.T) {
	m := newDesktopAuthManager()
	m.sessionPath = filepath.Join(t.TempDir(), "desktop-session.json")
	app := &App{desktopAuth: m}
	rec := httptest.NewRecorder()
	app.handleDesktopCallback(rec, httptest.NewRequest(http.MethodGet, "/auth/callback", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status=%d want 400", rec.Code)
	}
}
