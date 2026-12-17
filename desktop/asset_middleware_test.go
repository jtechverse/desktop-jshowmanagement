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
		"index.html":  {Data: []byte("<html><head><title>t</title></head><body>app</body></html>")},
		"favicon.ico": {Data: []byte("ico")},
	}
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("next:" + r.URL.Path))
	})
	handler := assetMiddleware(assets)(next)

	// SPA navigations to client routes (incl. /login after a server-switch
	// reload) must be served index.html WITH the Wails runtime+IPC scripts
	// injected: Wails' own AssetServer only injects for "/" or
	// "/index.html" paths, so without this the webview loads with no
	// window.go/window.wails and the app wedges in web mode (desktop-only
	// menus like Presentasi never appear).
	for _, p := range []string{"/app/rundowns/1/editor", "/login", "/app/showtime/3"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, p, nil)
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
		handler.ServeHTTP(rec, req)
		body := rec.Body.String()
		if rec.Code != http.StatusOK ||
			!strings.Contains(body, `<script src="/wails/runtime.js"></script>`) ||
			!strings.Contains(body, `<script src="/wails/ipc.js"></script>`) ||
			!strings.Contains(body, "<body>app</body>") ||
			strings.Contains(body, "next:") {
			t.Fatalf("SPA injection for %s failed: code=%d body=%s", p, rec.Code, body)
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
			t.Fatalf("SPA injection for %s: content-type=%q, want text/html", p, ct)
		}
	}

	// "/" and trailing-slash paths keep the rewrite-to-next flow so the
	// outer Wails AssetServer performs its own injection exactly once.
	for _, p := range []string{"/", "/app/"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, p, nil)
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK || rec.Body.String() != "next:/index.html" {
			t.Fatalf("root rewrite for %s failed: code=%d body=%s", p, rec.Code, rec.Body.String())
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
