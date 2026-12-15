package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// ---------------------------------------------------------------------------
// Desktop auto-update.
//
// Channel: backend endpoint GET {apiBase}/desktop/latest (diisi oleh GitHub
// Actions rilis desktop setiap push ke main). Alur:
//   1. Frontend memanggil CheckDesktopUpdate(apiBase) saat aplikasi dibuka
//      (dan dari tombol "Periksa pembaruan" di halaman Akun).
//   2. Bila versi manifest lebih baru, frontend menampilkan banner.
//   3. InstallDesktopUpdate mengunduh artifact, memverifikasi SHA256,
//      lalu menjalankan helper PowerShell yang menunggu aplikasi ini keluar,
//      mengganti .exe (dengan backup .bak untuk rollback), dan menjalankan
//      ulang aplikasi. Aplikasi ini keluar (runtime.Quit) setelah helper jalan.
// ---------------------------------------------------------------------------

const (
	updateCheckTimeout    = 15 * time.Second
	updateDownloadTimeout = 10 * time.Minute
)

// UpdateArtifact adalah satu file executable dari manifest rilis.
type UpdateArtifact struct {
	Name   string `json:"name"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

// UpdateManifest adalah isi update.json dari backend (GET /desktop/latest).
type UpdateManifest struct {
	Version     string         `json:"version"`
	Channel     string         `json:"channel,omitempty"`
	Mandatory   bool           `json:"mandatory"`
	Notes       string         `json:"notes,omitempty"`
	PublishedAt string         `json:"publishedAt,omitempty"`
	DownloadURL string         `json:"downloadUrl"`
	Artifact    UpdateArtifact `json:"artifact"`
}

// UpdateInfo adalah hasil pemeriksaan update untuk frontend: manifest +
// versi yang sedang berjalan + keputusan update tersedia atau tidak.
type UpdateInfo struct {
	UpdateManifest
	CurrentVersion  string `json:"currentVersion"`
	UpdateAvailable bool   `json:"updateAvailable"`
}

// compareVersions membandingkan dua versi format X.Y.Z (prefix "v" dan
// suffix -prerelease/+build diabaikan). Mengembalikan -1/0/1.
func compareVersions(a, b string) int {
	pa, pb := parseVersionCore(a), parseVersionCore(b)
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			if pa[i] < pb[i] {
				return -1
			}
			return 1
		}
	}
	return 0
}

func parseVersionCore(v string) [3]int {
	var out [3]int
	v = strings.TrimSpace(v)
	v = strings.TrimPrefix(v, "v")
	if idx := strings.IndexAny(v, "-+"); idx >= 0 {
		v = v[:idx]
	}
	parts := strings.Split(v, ".")
	for i := 0; i < len(parts) && i < 3; i++ {
		n, err := strconv.Atoi(strings.TrimSpace(parts[i]))
		if err != nil {
			n = 0
		}
		out[i] = n
	}
	return out
}

func (a *App) emitEvent(name string, payload interface{}) {
	if a != nil && a.ctx != nil {
		runtime.EventsEmit(a.ctx, name, payload)
	}
}

func resolveDownloadURL(apiBase, downloadURL string) (string, error) {
	if strings.HasPrefix(downloadURL, "http://") || strings.HasPrefix(downloadURL, "https://") {
		return downloadURL, nil
	}
	base, err := url.Parse(strings.TrimRight(apiBase, "/"))
	if err != nil {
		return "", fmt.Errorf("apiBase tidak valid: %w", err)
	}
	rel, err := url.Parse(downloadURL)
	if err != nil {
		return "", fmt.Errorf("downloadUrl tidak valid: %w", err)
	}
	return base.ResolveReference(rel).String(), nil
}

// CheckDesktopUpdate memeriksa channel update di backend. 404 dari backend
// (belum ada rilis) diperlakukan sebagai "tidak ada update", bukan error.
func (a *App) CheckDesktopUpdate(apiBase string) (UpdateInfo, error) {
	info := UpdateInfo{CurrentVersion: Version}
	apiBase = strings.TrimRight(strings.TrimSpace(apiBase), "/")
	if apiBase == "" {
		return info, fmt.Errorf("apiBase kosong")
	}

	ctx, cancel := context.WithTimeout(context.Background(), updateCheckTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, apiBase+"/desktop/latest", nil)
	if err != nil {
		return info, err
	}
	req.Header.Set("User-Agent", "JSHOWMANAGEMENT-Desktop/"+Version)
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return info, fmt.Errorf("gagal memeriksa pembaruan: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return info, nil
	}
	if resp.StatusCode != http.StatusOK {
		return info, fmt.Errorf("gagal memeriksa pembaruan (HTTP %d)", resp.StatusCode)
	}

	var manifest UpdateManifest
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&manifest); err != nil {
		return info, fmt.Errorf("manifest update tidak valid: %w", err)
	}
	if manifest.Version == "" || manifest.Artifact.Name == "" || manifest.Artifact.SHA256 == "" {
		return info, fmt.Errorf("manifest update tidak lengkap")
	}

	resolved, err := resolveDownloadURL(apiBase, manifest.DownloadURL)
	if err != nil {
		return info, err
	}
	manifest.DownloadURL = resolved

	info.UpdateManifest = manifest
	info.UpdateAvailable = compareVersions(manifest.Version, Version) > 0
	if info.UpdateAvailable {
		a.emitEvent("desktop:update-available", info)
	}
	return info, nil
}

func updatesDir() (string, error) {
	if base := os.Getenv("LOCALAPPDATA"); base != "" {
		return filepath.Join(base, "JSHOWMANAGEMENT", "updates"), nil
	}
	if cache, err := os.UserCacheDir(); err == nil && cache != "" {
		return filepath.Join(cache, "JSHOWMANAGEMENT", "updates"), nil
	}
	return filepath.Join(os.TempDir(), "JSHOWMANAGEMENT-updates"), nil
}

// countingReader menghitung byte yang lewat dan melaporkan persen bulat
// yang berubah lewat callback (agar frontend tidak kebanjiran event).
type countingReader struct {
	r         io.Reader
	total     int64
	written   int64
	lastPct   int
	onPercent func(pct int)
}

func (c *countingReader) Read(b []byte) (int, error) {
	n, err := c.r.Read(b)
	if n > 0 {
		c.written += int64(n)
		if c.onPercent != nil && c.total > 0 {
			pct := int(c.written * 100 / c.total)
			if pct != c.lastPct {
				c.lastPct = pct
				c.onPercent(pct)
			}
		}
	}
	return n, err
}

// downloadAndVerify mengunduh artifact dalam SATU pass ke file sementara di
// destDir sambil menghitung SHA256 dan ukuran, memverifikasinya terhadap
// manifest, lalu me-rename menjadi destName. File yang gagal verifikasi
// selalu dihapus — tidak pernah ada file setengah jadi yang terpasang.
func downloadAndVerify(ctx context.Context, downloadURL, wantSHA256 string, wantSize int64, destDir, destName string, onPercent func(pct int)) (string, error) {
	if err := os.MkdirAll(destDir, 0o755); err != nil {
		return "", err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "JSHOWMANAGEMENT-Desktop/"+Version)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("gagal mengunduh pembaruan: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("gagal mengunduh pembaruan (HTTP %d)", resp.StatusCode)
	}

	total := resp.ContentLength
	if total <= 0 {
		total = wantSize
	}

	tmpPath := filepath.Join(destDir, destName+".download")
	out, err := os.Create(tmpPath)
	if err != nil {
		return "", err
	}
	hasher := sha256.New()
	counter := &countingReader{r: resp.Body, total: total, lastPct: -1, onPercent: onPercent}
	written, copyErr := io.Copy(io.MultiWriter(out, hasher), counter)
	closeErr := out.Close()
	if copyErr != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("gagal mengunduh pembaruan: %w", copyErr)
	}
	if closeErr != nil {
		_ = os.Remove(tmpPath)
		return "", closeErr
	}
	gotSHA := hex.EncodeToString(hasher.Sum(nil))
	// SHA256 is the authority: when it matches, the bytes are exactly the
	// released artifact even if the manifest's size field disagrees (a
	// stale/wrong size must never block a verified update). Only when the
	// hash also fails do we report which check tripped.
	if !strings.EqualFold(gotSHA, strings.TrimSpace(wantSHA256)) {
		_ = os.Remove(tmpPath)
		if wantSize > 0 && written != wantSize {
			return "", fmt.Errorf("ukuran file tidak cocok (unduh %d byte, manifest %d byte) dan SHA256 tidak cocok — unduhan tidak dipasang", written, wantSize)
		}
		return "", fmt.Errorf("verifikasi SHA256 gagal — unduhan tidak dipasang")
	}
	if onPercent != nil {
		onPercent(100)
	}
	finalPath := filepath.Join(destDir, destName)
	if err := os.Rename(tmpPath, finalPath); err != nil {
		return "", err
	}
	return finalPath, nil
}

func psQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

// buildInstallerScript menulis helper PowerShell yang: menunggu proses
// aplikasi ini (pid) keluar, membackup exe lama ke .bak, menimpa exe dengan
// yang baru (retry bila masih terkunci), lalu menjalankan ulang aplikasi.
// Bila penimpaan gagal total, backup dipulihkan dan dijalankan.
func buildInstallerScript(dir, targetExe, sourceExe string, pid int) (string, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	script := `$ErrorActionPreference = 'Stop'
$target = ` + psQuote(targetExe) + `
$source = ` + psQuote(sourceExe) + `
$backup = "$target.bak"
$waitPid = ` + strconv.Itoa(pid) + `
try {
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Process -Id $waitPid -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) {
        Start-Sleep -Milliseconds 300
    }
    Start-Sleep -Milliseconds 500
    Copy-Item $target $backup -Force
    $installed = $false
    foreach ($attempt in 1..20) {
        try { Copy-Item $source $target -Force; $installed = $true; break }
        catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $installed) {
        Copy-Item $backup $target -Force
    }
    # Relaunch with retries: right after replacement an AV scanner can
    # momentarily lock the new exe, and a single Start-Process failure
    # previously left the user with no running app at all.
    $launched = $false
    foreach ($attempt in 1..5) {
        try {
            Start-Process -FilePath $target -WorkingDirectory (Split-Path -Parent $target)
            $launched = $true
            break
        } catch { Start-Sleep -Milliseconds 800 }
    }
    if (-not $launched) { Start-Process -FilePath $target }
} finally {
    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $source -Force -ErrorAction SilentlyContinue
}
`
	scriptPath := filepath.Join(dir, fmt.Sprintf("install-update-%d.ps1", pid))
	if err := os.WriteFile(scriptPath, []byte(script), 0o644); err != nil {
		return "", err
	}
	return scriptPath, nil
}

// InstallDesktopUpdate mengunduh, memverifikasi, lalu memasang versi baru.
// Aplikasi keluar tak lama setelah helper PowerShell ter-spawn; helper akan
// menjalankan ulang aplikasi dengan versi baru.
func (a *App) InstallDesktopUpdate(info UpdateInfo) error {
	if !info.UpdateAvailable || compareVersions(info.UpdateManifest.Version, Version) <= 0 {
		return fmt.Errorf("tidak ada pembaruan yang lebih baru untuk dipasang")
	}
	if info.DownloadURL == "" || info.Artifact.SHA256 == "" {
		return fmt.Errorf("informasi pembaruan tidak lengkap")
	}

	currentExe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("tidak dapat menentukan lokasi aplikasi: %w", err)
	}
	dir, err := updatesDir()
	if err != nil {
		return err
	}
	artifactName := filepath.Base(info.Artifact.Name)

	ctx, cancel := context.WithTimeout(context.Background(), updateDownloadTimeout)
	defer cancel()
	downloaded, err := downloadAndVerify(ctx, info.DownloadURL, info.Artifact.SHA256, info.Artifact.Size, dir, artifactName, func(pct int) {
		a.emitEvent("desktop:update-progress", map[string]interface{}{
			"version": info.UpdateManifest.Version,
			"percent": pct,
		})
	})
	if err != nil {
		return err
	}

	scriptPath, err := buildInstallerScript(dir, currentExe, downloaded, os.Getpid())
	if err != nil {
		return fmt.Errorf("gagal menyiapkan pemasang update: %w", err)
	}
	if err := spawnInstallerHelper(scriptPath); err != nil {
		return fmt.Errorf("gagal menjalankan pemasang update: %w", err)
	}

	a.emitEvent("desktop:update-progress", map[string]interface{}{
		"version": info.UpdateManifest.Version,
		"percent": 100,
	})
	// Beri frontend waktu menampilkan status "memasang" sebelum keluar.
	// exitProcessForUpdate benar-benar mengakhiri proses (termasuk systray):
	// runtime.Quit saja tidak cukup karena goroutine systray menahan proses
	// tetap hidup — helper pemasang lalu tidak bisa menimpa exe yang masih
	// terkunci, memulihkan exe lama, dan update tidak pernah terpasang.
	go func() {
		time.Sleep(600 * time.Millisecond)
		exitProcessForUpdate(a.ctx)
	}()
	return nil
}
