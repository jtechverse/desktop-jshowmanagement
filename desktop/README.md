# JSHOWMANAGEMENT Desktop (Go + Wails)

Native Windows desktop shell for JSHOWMANAGEMENT. It embeds the **exact same
React build** as the web version (`../frontend`), so the UX is identical by
construction — one UI codebase, two distributions. The Go layer is a thin
Wails v2 shell: native window (1440×900, dark theme) plus `App` bindings
(`GetAppInfo`, `GetPlatform`) the frontend can call via `window.go.main.App`
(the Account page shows the desktop version/platform when running here).

## Prerequisites

- Go 1.22+ (`go version`)
- Node.js 20+ with the frontend dependencies installed
- Microsoft Edge WebView2 Runtime (preinstalled on Windows 10/11; the loader
  DLL is embedded by `wails build`, only the runtime is required)

## Build

```powershell
cd desktop
# Optional but recommended for real deployments: point the embedded UI at the
# production backend BEFORE building (values are baked into the JS bundle).
$env:VITE_API_URL = 'https://api.jshowmanagement.example/api'
$env:VITE_SOCKET_URL = 'https://api.jshowmanagement.example'

.\build.ps1
# -> build\bin\jshowmanagement-desktop.exe
```

If the env vars are unset, the script defaults to `http://localhost:4100`
(backend dev server). **Always build through the Wails CLI** (`wails build`,
installed via `go install github.com/wailsapp/wails/v2/cmd/wails@latest`):
plain `go build` produces an exe that Wails deliberately refuses to run
(build-tags guard dialog) and lacks the embedded WebView2 loader.

`build.ps1` runs: frontend production build → copy `../frontend/dist` to
`./frontend/dist` (the embed root) → `wails build`.

## Dev

```powershell
wails dev   # Go shell + Vite dev server with hot reload (uses ../frontend)
```

## Google login (desktop)

Clicking **Masuk dengan Google** in the desktop app does **not** navigate
the embedded webview. Instead the Go shell opens the system browser at the
backend authorize URL with a loopback `desktop_redirect`
(`http://127.0.0.1:{port}/auth/callback`, RFC 8252 style). After Google
sign-in the backend redirects the browser to that loopback listener with a
one-time code; Go exchanges it server-side for a session, persists the
refresh cookie under `%APPDATA%/JSHOWMANAGEMENT/desktop-session.json`
(0600), and emits `desktop-auth-complete` to the frontend. Later launches
restore the session via `RestoreDesktopSession` (refresh rotation handled
Go-side). No access token ever travels in a redirect URL. Email/password
login and registration are likewise proxied through Go
(`DesktopLogin`/`DesktopRegister`) so their refresh cookies land in the
same persisted session — the WebView2 cookie jar alone does **not**
survive relaunches reliably, which is why the Go store is authoritative.
All silent refreshes in the desktop shell go through
`RestoreDesktopSession`; logout purges the stored session.

Backend requirement: `CORS_ORIGINS` must include the Wails origins
(`https://wails.localhost,http://wails.localhost`) — see `backend/.env.example`.

## Resolume Arena via OSC

Desktop-only feature: trigger Resolume clips from the show timeline.

- In Resolume: **Preferences → OSC → OSC Input ON** (default UDP port 7000).
- Markers are created per rundown — from the web **Resolume OSC** page or
  the desktop one — and stored on the backend
  (`/rundowns/:id/resolume-markers`). The desktop engine syncs enabled
  markers for the selected rundown every 5 seconds while a session runs.
- Each marker maps freely: trigger type `timecode` (show-elapsed position)
  or `segment_start` (fires whenever that segment becomes active,
  including re-entry via BACK), to `layer/clip/value` or a custom OSC
  address (e.g. `/composition/layers/1/video/opacity`).
- Default clip address: `/composition/layers/{L}/clips/{C}/connect` with
  value 1 = trigger (0 = release) — the documented Resolume Arena format.
- While a show runs, the Showtime page streams the compact sync payload
  (session, rundown, current segment, elapsed position excluding HOLD
  pauses, API base + token) to the Go scheduler every second. Timecode
  markers fire **exactly once per session** when crossed; segment markers
  fire on entry. A new session resets timecode firings.
- Connection settings (host/port) stay local to this machine in
  `%APPDATA%/JSHOWMANAGEMENT/resolume.json`; legacy local mappings in that
  file are still honored when no backend markers have loaded yet for the
  selected rundown (backend markers take precedence once synced).
- The mapping form has a **Tembak tes** (test-fire) button so you can verify
  an address against a live Resolume before the show.

> ⚠️ Never ship a plain `go build` binary: Wails shows a
> "build without the correct build tags" dialog. Always build with
> `.\build.ps1` (or `wails build`); the output at
> `build/bin/jshowmanagement-desktop.exe` (also copied to the project root
> by the script) is the runnable artifact.

## Presentation playback (PPT/PDF)

Desktop-only: open **Presentasi** in the sidebar, pick a rundown, pick a
`.ppt/.pptx/.pdf` file, render it, then **Mulai tayang**:

- PPT/PPTX slides are exported to PNG through the installed Microsoft
  PowerPoint COM automation (`Slide.Export`); without PowerPoint the app
  tells you to install it or use the PDF path.
- PDF pages are rasterized by driving the installed Chrome/Edge PDF viewer
  headlessly (one screenshot per page, fit-to-window).
- Renders are cached per file (content hash) under the user cache dir, so
  reopening the same deck is instant.
- While live, the current slide frame (JPEG) is pushed to the backend over
  HTTPS multipart (`POST /rundowns/:id/presentations/:pid/frame`); the
  backend relays it to the web app and stage monitors in real time.
  Stage-monitor display mode per output (rundown / presentation PiP) is
  configured in the web editor's Stage Monitor tab.
- Operator controls: prev/next/goto slide, autoplay interval, fullscreen
  window toggle, end presentation. The access token is supplied by the
  embedded frontend and refreshed by heartbeat (`SetPresentationToken`).

## Auto-update (push ke main → rilis otomatis)

Setiap push ke `main` yang menyentuh `desktop/` atau `frontend/` menjalankan
`.github/workflows/release-desktop.yml` di Windows runner:

1. Versi patch dinaikkan dari tag terakhir (`desktop-v0.1.1` → `desktop-v0.1.2`),
   lalu di-inject ke binary via `wails build -ldflags "-X main.Version=..."`.
2. `go test ./...` harus hijau sebelum build.
3. Exe dirilis sebagai GitHub Release (`JSHOWMANAGEMENT-Desktop-vX.Y.Z-windows-amd64.exe`
   + `update.json` + `SHA256SUMS.txt`), lalu diunggah juga ke VPS di
   `/var/www/jshowmanagement/backend/desktop-updates/`.
4. Backend menyajikannya lewat `GET /api/desktop/latest` +
   `GET /api/desktop/download/<file>` (hanya nama file yang terdaftar di
   `update.json` yang bisa diunduh).

Di sisi aplikasi: saat dibuka, frontend memanggil binding `CheckDesktopUpdate`
(banner muncul bila versi di manifest lebih baru; halaman **Akun** punya tombol
**Periksa pembaruan** untuk cek manual). Instalasi (`InstallDesktopUpdate`)
mengunduh exe, **memverifikasi SHA256 + ukuran terhadap manifest**, lalu
menjalankan helper PowerShell yang menunggu aplikasi keluar, membackup exe lama
ke `.exe.bak`, menimpa exe, dan membuka kembali aplikasi. Rilis bertanda
`mandatory` tidak bisa ditutup banner-nya (aplikasi tetap bisa dipakai).

Prasyarat (Settings → Secrets and variables → Actions):

- Variables `DESKTOP_API_URL` (mis. `https://domainmu/api`) dan
  `DESKTOP_SOCKET_URL` (mis. `https://domainmu`). Workflow **gagal dengan
  sengaja** bila kosong/menunjuk localhost — mencegah exe produksi yang
  membakar alamat dev. Nilai ini tertanam ke bundle frontend saat build.
- Secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_PORT` (opsional) —
  sama dengan workflow deploy backend/frontend.

Build lokal dengan versi tertentu: `$env:DESKTOP_VERSION='0.2.0'; .\build.ps1`.

Dev lokal tanpa rilis: endpoint `/api/desktop/latest` menjawab 404
`NO_UPDATE_MANIFEST` dan aplikasi diam saja (tidak error, tidak ada banner).

## Layout

```
main.go        Wails app entry, embeds frontend/dist (asset server)
app.go         App bindings: GetAppInfo / GetPlatform
resolume.go    OSC/UDP scheduler: settings, clip mappings, timeline sync
resolume_test.go  Engine + real-UDP packet tests (go test ./...)
presentation.go   PPT/PDF playback manager + backend frame push
presentation_pdf.go  PDF rendering via headless Chromium (chromedp)
presentation_windows.go  PowerPoint COM slide export (Windows)
presentation_test.go   PDF/PPTX render integration tests (skip-aware)
presentation_api_test.go  Start/frame-push contract test vs stub backend
update.go        Auto-update: cek manifest, unduh + verifikasi SHA256, pasang via helper PowerShell
update_test.go   Version compare, check/download/verify tests (httptest stub backend)
copy-dist.mjs  Copies the web build into the embed root
build.ps1      Full pipeline: web build -> copy -> wails build
wails.json     Wails CLI config
```
