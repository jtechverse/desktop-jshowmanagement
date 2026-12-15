package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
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

	restored, err := app.RestoreDesktopSession()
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

	restored, err := app.RestoreDesktopSession()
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
