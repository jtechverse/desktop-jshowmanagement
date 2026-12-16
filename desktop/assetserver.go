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
					if _, err := fs.Stat(assets, strings.TrimPrefix(p, "/")); err != nil {
						r2 := r.Clone(r.Context())
						r2.URL.Path = "/index.html"
						next.ServeHTTP(w, r2)
						return
					}
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}
