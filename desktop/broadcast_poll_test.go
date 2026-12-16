package main

import (
	"encoding/base64"
	"encoding/json"
	"testing"
	"time"
)

func TestMarkBroadcastSeenOncePerProcess(t *testing.T) {
	a := &App{}
	if a.markBroadcastSeen("b1") {
		t.Fatal("first sight must not report already-seen")
	}
	if !a.markBroadcastSeen("b1") {
		t.Fatal("second sight must report already-seen")
	}
	if a.markBroadcastSeen("b2") {
		t.Fatal("different id must not report already-seen")
	}
}

func TestJwtExpUnix(t *testing.T) {
	exp := time.Now().Add(10 * time.Minute).Unix()
	payload, _ := json.Marshal(map[string]any{"sub": "3", "exp": exp})
	token := "x." + base64.RawURLEncoding.EncodeToString(payload) + ".y"
	if got := jwtExpUnix(token); got != exp {
		t.Fatalf("jwtExpUnix=%d want %d", got, exp)
	}
	if got := jwtExpUnix("not-a-jwt"); got != 0 {
		t.Fatalf("garbage token exp=%d want 0", got)
	}
}

func TestCachedBroadcastTokenRespectsExpiry(t *testing.T) {
	a := &App{}
	mk := func(exp int64) string {
		payload, _ := json.Marshal(map[string]any{"sub": "3", "exp": exp})
		return "x." + base64.RawURLEncoding.EncodeToString(payload) + ".y"
	}
	a.storeBroadcastToken(mk(time.Now().Add(-time.Minute).Unix()))
	if got := a.cachedBroadcastToken(); got != "" {
		t.Fatalf("expired token must not be reused, got %q", got)
	}
	fresh := mk(time.Now().Add(10 * time.Minute).Unix())
	a.storeBroadcastToken(fresh)
	if got := a.cachedBroadcastToken(); got != fresh {
		t.Fatalf("fresh token must be reused, got %q", got)
	}
	a.clearBroadcastToken()
	if got := a.cachedBroadcastToken(); got != "" {
		t.Fatalf("cleared token must be empty, got %q", got)
	}
}
