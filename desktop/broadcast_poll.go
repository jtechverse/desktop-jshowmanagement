package main

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
)

// Tray broadcast poller.
//
// Previously the tray toast was triggered only from the frontend
// (showBroadcast in lib/broadcasts.ts), which meant it fired at most once
// per broadcast ever (persisted seen-set) and depended on the webview
// being awake — while the window sits hidden in the tray, webview timers
// and socket handling are throttled, so live broadcasts silently missed
// their tray popup. The Go shell now owns tray notifications:
//
//   - polls /broadcasts/active?platform=desktop every 30s (first tick ~2s
//     after startup) using the persisted desktop session (single-flight
//     refresh via RestoreDesktopSession), independent of the webview;
//   - toasts each broadcast id once per app process (memory-only seen-set),
//     so still-active broadcasts re-toast on every launch and new ones
//     toast as they arrive — including while hidden in the tray.
//
// The frontend keeps its in-app toast with its own seen-once semantics.
func (a *App) runBroadcastPoll() {
	time.Sleep(2 * time.Second)
	a.pollBroadcastsOnce()
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		a.pollBroadcastsOnce()
	}
}

func (a *App) pollBroadcastsOnce() {
	m := a.desktopAuth
	if m == nil {
		return
	}
	saved, ok := m.loadSession()
	if !ok {
		return
	}
	token := a.cachedBroadcastToken()
	if token == "" {
		payload, err := a.RestoreDesktopSession(saved.APIBase)
		if err != nil || payload == nil {
			return
		}
		tok, _ := payload["accessToken"].(string)
		if tok == "" {
			return
		}
		a.storeBroadcastToken(tok)
		token = tok
	}
	req, err := http.NewRequest(http.MethodGet, strings.TrimRight(saved.APIBase, "/")+"/broadcasts/active?platform=desktop", nil)
	if err != nil {
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := m.client.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		a.clearBroadcastToken()
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	var list []struct {
		ID      string `json:"id"`
		Title   string `json:"title"`
		Message string `json:"message"`
	}
	if json.Unmarshal(body, &list) != nil {
		return
	}
	for _, b := range list {
		if b.ID == "" || a.markBroadcastSeen(b.ID) {
			continue
		}
		_ = a.ShowBroadcastNotification(b.Title, b.Message)
	}
}

// markBroadcastSeen records id in this process's seen-set, reporting whether
// it was already present.
func (a *App) markBroadcastSeen(id string) bool {
	a.broadcastMu.Lock()
	defer a.broadcastMu.Unlock()
	if a.broadcastSeen == nil {
		a.broadcastSeen = map[string]bool{}
	}
	if a.broadcastSeen[id] {
		return true
	}
	a.broadcastSeen[id] = true
	return false
}

func (a *App) cachedBroadcastToken() string {
	a.broadcastMu.Lock()
	defer a.broadcastMu.Unlock()
	if a.broadcastToken != "" && jwtExpUnix(a.broadcastToken) > time.Now().Unix()+60 {
		return a.broadcastToken
	}
	return ""
}

func (a *App) storeBroadcastToken(tok string) {
	a.broadcastMu.Lock()
	defer a.broadcastMu.Unlock()
	a.broadcastToken = tok
}

func (a *App) clearBroadcastToken() {
	a.broadcastMu.Lock()
	defer a.broadcastMu.Unlock()
	a.broadcastToken = ""
}

func jwtExpUnix(token string) int64 {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return 0
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return 0
	}
	var claims struct {
		Exp int64 `json:"exp"`
	}
	if json.Unmarshal(raw, &claims) != nil {
		return 0
	}
	return claims.Exp
}
