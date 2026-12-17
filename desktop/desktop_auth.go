package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/pkg/browser"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows"
)

var dpapiEntropy = []byte("JSHOWMANAGEMENT/desktop-session/v1")

/**
 * The persisted refresh cookie is protected with Windows DPAPI
 * (per-user scope): only the same Windows user on this machine can
 * decrypt it. Stored format: "dpapi:v1:<base64>". Legacy plaintext
 * sessions (pre-DPAPI builds) are still read and get re-encrypted on
 * the next persist (refresh rotation).
 */
func blobFromBytes(b []byte) *windows.DataBlob {
	if len(b) == 0 {
		return &windows.DataBlob{}
	}
	return &windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
}

func bytesFromBlob(blob windows.DataBlob) []byte {
	if blob.Data == nil || blob.Size == 0 {
		return nil
	}
	return append([]byte(nil), unsafe.Slice(blob.Data, blob.Size)...)
}

func protectSessionCookie(cookie string) string {
	namePtr, err := windows.UTF16PtrFromString("JSHOWMANAGEMENT desktop session")
	if err != nil {
		return "plain:" + cookie
	}
	var out windows.DataBlob
	if err := windows.CryptProtectData(blobFromBytes([]byte(cookie)), namePtr, blobFromBytes(dpapiEntropy), 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return "plain:" + cookie
	}
	return "dpapi:v1:" + base64.StdEncoding.EncodeToString(bytesFromBlob(out))
}

func unprotectSessionCookie(stored string) (string, error) {
	if strings.HasPrefix(stored, "dpapi:v1:") {
		raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(stored, "dpapi:v1:"))
		if err != nil {
			return "", err
		}
		var namePtr *uint16
		var out windows.DataBlob
		if err := windows.CryptUnprotectData(blobFromBytes(raw), &namePtr, blobFromBytes(dpapiEntropy), 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
			return "", err
		}
		return string(bytesFromBlob(out)), nil
	}
	// Legacy plaintext (or explicit plain: fallback) — accept as-is.
	return strings.TrimPrefix(stored, "plain:"), nil
}

// ---------------------------------------------------------------------------
// Desktop Google login (OAuth 2.0 loopback flow, RFC 8252 style):
//
//  1. Frontend calls StartDesktopGoogleLogin(apiBase).
//  2. Go opens the SYSTEM browser at {apiBase}/auth/google?desktop_redirect=
//     http://127.0.0.1:{loopbackPort}/auth/callback
//  3. Backend completes Google sign-in and redirects the browser to the
//     loopback URL with a one-time code (never an access token in the URL).
//  4. Go's loopback handler exchanges that code server-side for a session
//     ({user, accessToken} + refresh cookie), persists the cookie locally,
//     and emits `desktop-auth-complete` to the frontend.
//  5. RestoreDesktopSession() lets later launches resume the session by
//     refreshing the stored cookie against the backend.
// ---------------------------------------------------------------------------

type desktopSessionFile struct {
	Cookie    string `json:"cookie"`
	APIBase   string `json:"apiBase"`
	UpdatedAt string `json:"updatedAt"`
}

type desktopAuthManager struct {
	mu          sync.Mutex
	server      *http.Server
	port        int
	apiBase     string
	sessionPath string
	// store is the encrypted single-file container (data.jshow); the
	// session blob lives there as entry "desktop-session.json". Nil in
	// legacy/test constructions that set sessionPath directly.
	store  kvStore
	client *http.Client
	// Single-flight restore: concurrent RestoreDesktopSession callers
	// (boot restore racing an HTTP-401 interceptor refresh) share ONE
	// backend refresh instead of presenting the same cookie twice — the
	// backend treats the duplicate as token reuse and revokes everything.
	restoreInFlight *restoreCall
}

type restoreCall struct {
	done    chan struct{}
	payload map[string]any
	err     error
}

func newDesktopAuthManager() *desktopAuthManager {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		dir = "."
	}
	return &desktopAuthManager{
		sessionPath: filepath.Join(dir, "JSHOWMANAGEMENT", "desktop-session.json"),
		store:       sharedStore(),
		client:      &http.Client{Timeout: 15 * time.Second},
	}
}

func (m *desktopAuthManager) ensureListeningLocked(app *App) (int, error) {
	if m.server != nil {
		return m.port, nil
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/auth/callback", app.handleDesktopCallback)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	m.port = ln.Addr().(*net.TCPAddr).Port
	m.server = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = m.server.Serve(ln) }()
	return m.port, nil
}

func (a *App) StartDesktopGoogleLogin(apiBase string) (map[string]any, error) {
	m := a.desktopAuth
	m.mu.Lock()
	m.apiBase = strings.TrimRight(apiBase, "/")
	port, err := m.ensureListeningLocked(a)
	base := m.apiBase
	m.mu.Unlock()
	if err != nil {
		return nil, fmt.Errorf("gagal memulai listener login lokal: %w", err)
	}
	if base == "" {
		return nil, fmt.Errorf("URL API backend belum diatur")
	}
	redirect := fmt.Sprintf("http://127.0.0.1:%d/auth/callback", port)
	authURL := fmt.Sprintf("%s/auth/google?desktop_redirect=%s", base, url.QueryEscape(redirect))
	if err := browser.OpenURL(authURL); err != nil {
		return nil, fmt.Errorf("gagal membuka browser: %w", err)
	}
	return map[string]any{"started": true, "port": port}, nil
}

func (a *App) handleDesktopCallback(w http.ResponseWriter, r *http.Request) {
	code := r.URL.Query().Get("code")
	if code == "" {
		a.emitDesktopAuthError("Kode login tidak diterima dari browser.")
		writeDesktopAuthHTML(w, http.StatusBadRequest, false, "Login gagal", "Kode login tidak diterima. Silakan coba lagi dari aplikasi desktop.")
		return
	}

	m := a.desktopAuth
	m.mu.Lock()
	apiBase := m.apiBase
	m.mu.Unlock()
	if apiBase == "" {
		a.emitDesktopAuthError("URL API backend belum diatur di aplikasi desktop.")
		writeDesktopAuthHTML(w, http.StatusInternalServerError, false, "Login gagal", "Konfigurasi API backend belum diatur.")
		return
	}

	payload, cookie, err := m.exchangeDesktopCode(apiBase, code)
	if err != nil {
		a.emitDesktopAuthError(err.Error())
		writeDesktopAuthHTML(w, http.StatusBadGateway, false, "Login gagal", "Tidak bisa menukar kode login. Silakan coba lagi dari aplikasi desktop.")
		return
	}

	m.persistSessionLocked(cookie, apiBase)

	if a.ctx != nil {
		wailsruntime.EventsEmit(a.ctx, "desktop-auth-complete", payload)
	}
	writeDesktopAuthHTML(w, http.StatusOK, true, "Login berhasil", "Kamu sudah bisa kembali ke aplikasi JSHOWMANAGEMENT dan menutup tab ini.")
}

func (a *App) emitDesktopAuthError(message string) {
	if a.ctx != nil {
		wailsruntime.EventsEmit(a.ctx, "desktop-auth-error", map[string]any{"message": message})
	}
}

func writeDesktopAuthHTML(w http.ResponseWriter, status int, success bool, title, message string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	color := "#FF6A00"
	if success {
		color = "#10B981"
	}
	fmt.Fprintf(w, `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><title>%s</title>
<style>body{font-family:Segoe UI,system-ui,sans-serif;background:#0F0F10;color:#E5E7EB;display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center;text-align:center}main{max-width:420px;padding:24px}h1{color:%s;font-size:22px}p{color:#9CA3AF;line-height:1.6}</style>
</head><body><main><h1>%s</h1><p>%s</p></main>
<script>setTimeout(function(){try{window.open('','_self');window.close();}catch(e){}},1200);</script>
</body></html>`, title, color, title, message)
}

func (m *desktopAuthManager) exchangeDesktopCode(apiBase, code string) (map[string]any, string, error) {
	body, _ := json.Marshal(map[string]string{"code": code})
	req, err := http.NewRequest(http.MethodPost, strings.TrimRight(apiBase, "/")+"/auth/desktop/exchange", bytes.NewReader(body))
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("tidak bisa menghubungi backend: %w", err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("backend menolak penukaran kode (%d): %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	var payload map[string]any
	if err := json.Unmarshal(respBody, &payload); err != nil {
		return nil, "", fmt.Errorf("respons backend tidak valid: %w", err)
	}
	return payload, cookiePair(resp), nil
}

func cookiePair(resp *http.Response) string {
	for _, c := range resp.Header.Values("Set-Cookie") {
		pair := strings.TrimSpace(strings.SplitN(c, ";", 2)[0])
		if pair != "" {
			return pair
		}
	}
	return ""
}

func (m *desktopAuthManager) persistSessionLocked(cookie, apiBase string) {
	if cookie == "" {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.persistSession(cookie, apiBase)
}

func (m *desktopAuthManager) persistSession(cookie, apiBase string) {
	data, err := json.Marshal(desktopSessionFile{
		Cookie:    protectSessionCookie(cookie),
		APIBase:   apiBase,
		UpdatedAt: time.Now().Format(time.RFC3339),
	})
	if err != nil {
		return
	}
	if m.store != nil {
		_ = m.store.Put("desktop-session.json", data)
		return
	}
	if err := os.MkdirAll(filepath.Dir(m.sessionPath), 0o755); err != nil {
		return
	}
	// Unique temp name: concurrent persists must never share (and corrupt)
	// one staging file.
	tmp := fmt.Sprintf("%s.%d.tmp", m.sessionPath, time.Now().UnixNano())
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return
	}
	_ = os.Rename(tmp, m.sessionPath)
}

// clearStoredSession removes the persisted session from the container
// (and any legacy plain file).
func (m *desktopAuthManager) clearStoredSession() {
	if m.store != nil {
		_ = m.store.Delete("desktop-session.json")
	}
	_ = os.Remove(m.sessionPath)
}

func (m *desktopAuthManager) loadSession() (desktopSessionFile, bool) {
	var data []byte
	if m.store != nil {
		if stored, ok := m.store.Get("desktop-session.json"); ok {
			data = stored
		}
	}
	if len(data) == 0 {
		raw, err := os.ReadFile(m.sessionPath)
		if err != nil {
			return desktopSessionFile{}, false
		}
		data = raw
	}
	var s desktopSessionFile
	if json.Unmarshal(data, &s) != nil || s.Cookie == "" || s.APIBase == "" {
		return desktopSessionFile{}, false
	}
	plain, err := unprotectSessionCookie(s.Cookie)
	if err != nil {
		return desktopSessionFile{}, false
	}
	s.Cookie = plain
	return s, true
}

// desktopAuthRequest performs a JSON auth request against the backend and
// persists any refresh cookie it receives, so the session survives restarts
// independently of the WebView2 cookie jar (which is not persistent).
func (m *desktopAuthManager) authRequest(path string, payload map[string]string, apiBase string) (map[string]any, error) {
	base := strings.TrimRight(apiBase, "/")
	if base == "" {
		return nil, fmt.Errorf("URL API backend belum diatur")
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, base+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("tidak bisa menghubungi backend: %w", err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var errBody struct {
			Error string `json:"error"`
			Code  string `json:"code"`
		}
		_ = json.Unmarshal(respBody, &errBody)
		if errBody.Error != "" {
			return nil, fmt.Errorf("%s", errBody.Error)
		}
		return nil, fmt.Errorf("backend menolak permintaan (%d)", resp.StatusCode)
	}
	if pair := cookiePair(resp); pair != "" {
		m.persistSessionLocked(pair, base)
	}
	var payloadOut map[string]any
	if err := json.Unmarshal(respBody, &payloadOut); err != nil {
		return nil, fmt.Errorf("respons backend tidak valid: %w", err)
	}
	return payloadOut, nil
}

func (a *App) DesktopLogin(email string, password string, apiBase string) (map[string]any, error) {
	return a.desktopAuth.authRequest("/auth/login", map[string]string{
		"email": email, "password": password,
	}, apiBase)
}

func (a *App) DesktopRegister(name string, email string, password string, apiBase string) (map[string]any, error) {
	return a.desktopAuth.authRequest("/auth/register", map[string]string{
		"name": name, "email": email, "password": password,
	}, apiBase)
}

func (a *App) DesktopLogout() error {
	m := a.desktopAuth
	if saved, ok := m.loadSession(); ok {
		req, err := http.NewRequest(http.MethodPost, strings.TrimRight(saved.APIBase, "/")+"/auth/logout", bytes.NewReader([]byte("{}")))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Cookie", saved.Cookie)
			if resp, err := m.client.Do(req); err == nil {
				resp.Body.Close()
			}
		}
	}
	m.clearStoredSession()
	return nil
}

func (a *App) ClearDesktopSession() {
	a.desktopAuth.clearStoredSession()
}

// RestoreDesktopSession resumes the persisted session ONLY when it belongs
// to the server the frontend is currently pointing at (production vs a
// SERVER JSHOWMANAGEMENT LOKAL instance). A stored session for another
// server is left untouched on disk but never presented here.
func (a *App) RestoreDesktopSession(apiBase string) (map[string]any, error) {
	m := a.desktopAuth
	m.mu.Lock()
	if m.restoreInFlight != nil {
		call := m.restoreInFlight
		m.mu.Unlock()
		<-call.done
		return call.payload, call.err
	}
	call := &restoreCall{done: make(chan struct{})}
	m.restoreInFlight = call
	m.mu.Unlock()

	payload, err := m.restoreSessionOnce(apiBase)

	m.mu.Lock()
	call.payload, call.err = payload, err
	m.restoreInFlight = nil
	close(call.done)
	m.mu.Unlock()
	return payload, err
}

// sameLocalServerFamily reports whether both API bases live on private /
// loopback IP hosts. A local server instance whose LAN IP changed is the
// SAME backend (same DB, same JWT secret) at a new address: its stored
// refresh cookie remains valid when presented to the new address. Any
// public-host pairing (e.g. production) is never treated as family.
func sameLocalServerFamily(a, b string) bool {
	hostIsLocalIP := func(raw string) bool {
		u, err := url.Parse(strings.TrimRight(strings.TrimSpace(raw), "/"))
		if err != nil {
			return false
		}
		ip := net.ParseIP(u.Hostname())
		return ip != nil && (ip.IsPrivate() || ip.IsLoopback())
	}
	return hostIsLocalIP(a) && hostIsLocalIP(b)
}

func (m *desktopAuthManager) restoreSessionOnce(apiBase string) (map[string]any, error) {
	expected := strings.TrimRight(strings.TrimSpace(apiBase), "/")
	for attempt := 0; attempt < 2; attempt++ {
		saved, ok := m.loadSession()
		if !ok {
			return nil, nil
		}
		refreshBase := strings.TrimRight(strings.TrimSpace(saved.APIBase), "/")
		if expected != "" && refreshBase != expected {
			if !sameLocalServerFamily(saved.APIBase, expected) {
				return nil, nil // Session belongs to another server — never present it here.
			}
			// Same local instance at its new LAN address: refresh against
			// the reachable address and re-persist the session there.
			refreshBase = expected
		}
		req, err := http.NewRequest(http.MethodPost, refreshBase+"/auth/refresh", bytes.NewReader([]byte("{}")))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Cookie", saved.Cookie)
		resp, err := m.client.Do(req)
		if err != nil {
			return nil, nil // Offline at boot: stay logged out, don't block the UI.
		}
		respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		status := resp.StatusCode
		pair := cookiePair(resp)
		resp.Body.Close()
		if status == http.StatusUnauthorized || status == http.StatusForbidden {
			// If the file's cookie CHANGED since we loaded it, another
			// instance/call already rotated it successfully — retry once
			// with the fresh cookie instead of deleting the good session.
			if current, ok2 := m.loadSession(); ok2 && current.Cookie != saved.Cookie {
				continue
			}
			// The presented cookie is definitively dead (and still the one
			// stored): clear it so the next launch doesn't loop on it.
			m.clearStoredSession()
			return nil, nil
		}
		if status < 200 || status >= 300 {
			return nil, nil
		}
		if pair != "" {
			m.persistSessionLocked(pair, refreshBase)
		}
		var payload map[string]any
		if err := json.Unmarshal(respBody, &payload); err != nil {
			return nil, nil
		}
		return payload, nil
	}
	return nil, nil
}
