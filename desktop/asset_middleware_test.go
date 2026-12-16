package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestAssetMiddlewareSPAAndApiFallback(t *testing.T) {
	assets := fstest.MapFS{
		"index.html":  {Data: []byte("<html>app</html>")},
		"favicon.ico": {Data: []byte("ico")},
	}
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("next:" + r.URL.Path))
	})
	handler := assetMiddleware(assets)(next)

	// SPA navigations to client routes (incl. /login after a server-switch
	// reload) -> served index.html (rewritten path), never a 404 page.
	for _, p := range []string{"/app/rundowns/1/editor", "/login", "/app/showtime/3"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, p, nil)
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "next:/index.html") {
			t.Fatalf("SPA rewrite for %s failed: code=%d body=%s", p, rec.Code, rec.Body.String())
		}
	}

	// Relative API calls get a JSON 503, never an HTML error page.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "SERVER_UNREACHABLE") {
		t.Fatalf("api fallback failed: code=%d body=%s", rec.Code, rec.Body.String())
	}

	// Wails IPC and dotted files pass through untouched.
	for _, p := range []string{"/wails/ipc", "/favicon.ico"} {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodGet, p, nil)
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "next:"+p) {
			t.Fatalf("passthrough %s failed: code=%d body=%s", p, rec.Code, rec.Body.String())
		}
	}
}
