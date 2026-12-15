# JSHOWMANAGEMENT Desktop — Rilis Aplikasi

Repositori rilis aplikasi desktop JSHOWMANAGEMENT (Go + Wails, Windows).
Aplikasi ini menanamkan build yang **persis sama** dengan aplikasi web, jadi
pengalaman pengguna identik di kedua distribusi.

## Unduh

- **Selalu versi terbaru:**
  [JSHOWMANAGEMENT-Desktop-windows-amd64.exe](https://github.com/jtechverse/desktop-jshowmanagement/releases/latest/download/JSHOWMANAGEMENT-Desktop-windows-amd64.exe)
- **Semua versi:** halaman [Releases](https://github.com/jtechverse/desktop-jshowmanagement/releases)
  (tag `desktop-vX.Y.Z`)

Persyaratan: Windows 10/11 64-bit dan Microsoft Edge WebView2 Runtime.
PowerPoint terinstall untuk pemutaran PPT/PPTX; Chrome/Edge untuk PDF.
Exe belum code-signing — bila SmartScreen muncul, klik **More info → Run anyway**.

Setelah terinstall, aplikasi memeriksa pembaruan otomatis setiap dibuka
(channel backend `GET /api/desktop/latest`, unduhan terverifikasi SHA256)
dan dapat diperiksa manual dari halaman **Akun → Periksa pembaruan**.

## Struktur repo

```
desktop/                 Go + Wails shell (sumber aplikasi desktop)
  build.ps1              Pipeline build lokal (frontend -> copy -> wails build)
  update.go              Klien auto-update (cek manifest, unduh, verifikasi, pasang)
frontend/                Snapshot sumber web untuk build tertanam
.github/workflows/
  release-desktop.yml    Pipeline rilis otomatis (push ke main)
```

> **Catatan sinkronisasi:** `frontend/` di repo ini adalah snapshot untuk
> build tertanam. Sumber kebenaran UI web ada di repo
> [`jtechverse/jshowmanagement`](https://github.com/jtechverse/jshowmanagement).
> Bila ada perubahan UI, salin pohon `frontend/` terbaru ke repo ini
> (tanpa `node_modules/`, `dist/`, `.git/`) **dalam commit yang sama**
> sebelum push, agar rilis desktop selalu memuat UI terkini.

## Versioning & rilis

- Versi mengikuti SemVer pada tag GitHub: **`desktop-vMAJOR.MINOR.PATCH`**.
- Setiap push ke `main` yang menyentuh `desktop/`, `frontend/`, atau workflow
  rilis menjalankan pipeline yang menaikkan **patch** dari tag terakhir
  (pertama kali: `desktop-v0.1.1`), menjalankan `go test ./...`, lalu build
  Wails dengan versi ter-inject (`-ldflags "-X main.Version=..."`) dan origin
  API produksi (`https://api.jshow.my.id`, dapat dioverride lewat repository
  variables `DESKTOP_API_URL` / `DESKTOP_SOCKET_URL` — nilai localhost ditolak).
- Hasil rilis: exe berversi (`JSHOWMANAGEMENT-Desktop-vX.Y.Z-windows-amd64.exe`),
  alias stabil tanpa versi untuk tautan unduhan permanen, `update.json`
  (manifest auto-update), dan `SHA256SUMS.txt`.
- Bila secrets `VPS_HOST/VPS_USER/VPS_SSH_KEY` diisi, artifact juga diunggah
  ke channel auto-update backend di VPS; tanpa secrets itu, GitHub Release
  tetap dibuat dan step VPS dilewati.
- Rilis manual (termasuk **mandatory** update) dapat dijalankan dari tab
  Actions → **Release Desktop (auto-update)** → Run workflow.

Pesan commit mengikuti Conventional Commits (`feat:`, `fix:`, `ci:`, …) dan
catatan rilis dibuat otomatis per rilis (pengunduhan, pemasangan,
persyaratan, integritas SHA256, commit sumber).

## Build lokal

```powershell
cd desktop
$env:VITE_API_URL = 'https://api.jshow.my.id/api'      # produksi
$env:VITE_SOCKET_URL = 'https://api.jshow.my.id'       # produksi
$env:DESKTOP_VERSION = '0.1.0'                          # opsional
.\build.ps1
# -> build\bin\jshowmanagement-desktop.exe
```

Selalu build melalui Wails CLI (`wails build`, terpasang via
`go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.2`) — plain
`go build` menghasilkan exe yang sengaja ditolak Wails (build-tags guard).
