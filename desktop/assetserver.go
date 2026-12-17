package main

import (
	"io"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// assetMiddleware keeps the WebView2 error page out of the app shell:
//   - Relative /api and /socket.io calls (endpoint not switched yet) get a
//     JSON 503 the frontend handles with a normal error message, instead of
//     an asset-server 404 page or a failed navigation.
//   - Browser navigations to client-side routes (no file extension, e.g.
//     /login after a server switch + reload) are served index.html so React
//     Router can take over instead of WebView2's "page can't be found".
//
// CRITICAL — Wails runtime injection: Wails' AssetServer only injects the
// runtime + IPC scripts (which define window.go / window.wails) into HTML
// responses for paths ending in "/" or "/index.html". A hard reload at a
// client route such as /login therefore used to load the app WITHOUT any
// Wails globals: desktop detection never flipped true and desktop-only UI
// (Presentasi menu, Resolume controls) stayed hidden for the whole session.
// For those SPA routes this middleware serves index.html itself with the
// same two script tags injected; "/" and trailing-slash paths keep the
// rewrite-to-next flow so Wails performs its own injection exactly once.
func assetMiddleware(assets fs.FS) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			p := r.URL.Path
			if strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/socket.io/") {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = io.WriteString(w, `{"error":"Server belum dipilih atau tidak terjangkau","code":"SERVER_UNREACHABLE"}`)
				return
			}
			if r.Method == http.MethodGet && !strings.HasPrefix(p, "/wails/") && !strings.Contains(path.Base(p), ".") {
				if strings.Contains(r.Header.Get("Accept"), "text/html") {
					name := strings.TrimPrefix(p, "/")
					if name == "" || strings.HasSuffix(name, "/") {
						// "/" and trailing-slash paths: rewrite and let the
						// outer Wails AssetServer inject its scripts.
						if _, err := fs.Stat(assets, name); err != nil {
							r2 := r.Clone(r.Context())
							r2.URL.Path = "/index.html"
							next.ServeHTTP(w, r2)
							return
						}
					} else if _, err := fs.Stat(assets, name); err != nil {
						// SPA client route (e.g. /login): serve index.html
						// with the Wails scripts injected ourselves —
						// Wails would never match this path for injection.
						serveIndexWithWailsScripts(w, assets)
						return
					}
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

// serveIndexWithWailsScripts writes index.html with the Wails runtime and
// IPC scripts injected into <head> — mirroring what Wails' AssetServer does
// for "/" and "/index.html" paths, for SPA routes it would never match.
func serveIndexWithWailsScripts(w http.ResponseWriter, assets fs.FS) {
	data, err := fs.ReadFile(assets, "index.html")
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = io.WriteString(w, "index.html tidak ditemukan")
		return
	}
	scripts := `<script src="/wails/runtime.js"></script><script src="/wails/ipc.js"></script>`
	html := string(data)
	if i := strings.Index(html, "</head>"); i >= 0 {
		html = html[:i] + scripts + html[i:]
	} else {
		html = scripts + html
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, html)
}
