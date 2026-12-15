package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"0.1.0", "0.1.0", 0},
		{"0.2.0", "0.1.0", 1},
		{"0.0.9", "0.1.0", -1},
		{"1.0.0", "0.9.9", 1},
		{"v0.1.1", "0.1.0", 1},
		{"0.1.0-beta", "0.1.0", 0},
		{"0.10.0", "0.9.0", 1},
	}
	for _, c := range cases {
		if got := compareVersions(c.a, c.b); got != c.want {
			t.Errorf("compareVersions(%q,%q)=%d want %d", c.a, c.b, got, c.want)
		}
	}
}

func updateTestServer(t *testing.T, manifestVersion string, exe []byte) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/desktop/latest", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"version":   manifestVersion,
			"channel":   "stable",
			"mandatory": false,
			"notes":     "Catatan uji",
			"artifact": map[string]interface{}{
				"name":   "app-new.exe",
				"sha256": sha256Hex(exe),
				"size":   len(exe),
			},
			"downloadUrl": "/api/desktop/download/app-new.exe",
		})
	})
	mux.HandleFunc("/api/desktop/download/app-new.exe", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(exe)
	})
	return httptest.NewServer(mux)
}

func TestCheckDesktopUpdateNewerAndResolvedURL(t *testing.T) {
	exe := []byte("fake-exe-baru")
	srv := updateTestServer(t, "0.2.0", exe)
	defer srv.Close()

	app := NewApp()
	info, err := app.CheckDesktopUpdate(srv.URL + "/api")
	if err != nil {
		t.Fatalf("CheckDesktopUpdate error: %v", err)
	}
	if !info.UpdateAvailable {
		t.Fatalf("expected update available for 0.2.0 vs current %s", Version)
	}
	wantURL := srv.URL + "/api/desktop/download/app-new.exe"
	if info.DownloadURL != wantURL {
		t.Fatalf("downloadUrl=%q want %q", info.DownloadURL, wantURL)
	}
	if info.CurrentVersion != Version {
		t.Fatalf("currentVersion=%q want %q", info.CurrentVersion, Version)
	}
}

func TestCheckDesktopUpdateSameVersionNotAvailable(t *testing.T) {
	srv := updateTestServer(t, Version, []byte("x"))
	defer srv.Close()

	app := NewApp()
	info, err := app.CheckDesktopUpdate(srv.URL + "/api")
	if err != nil {
		t.Fatalf("error: %v", err)
	}
	if info.UpdateAvailable {
		t.Fatalf("same version must not be update-available")
	}
}

func TestCheckDesktopUpdate404IsNoUpdate(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "nope", http.StatusNotFound)
	}))
	defer srv.Close()

	app := NewApp()
	info, err := app.CheckDesktopUpdate(srv.URL + "/api")
	if err != nil {
		t.Fatalf("404 harus nil error, got: %v", err)
	}
	if info.UpdateAvailable {
		t.Fatal("404 must not report update available")
	}
}

func TestDownloadAndVerifyOKAndProgress(t *testing.T) {
	exe := []byte(strings.Repeat("bytes-exe-", 5000))
	srv := updateTestServer(t, "0.2.0", exe)
	defer srv.Close()

	dir := t.TempDir()
	var lastPct = -1
	path, err := downloadAndVerify(context.Background(), srv.URL+"/api/desktop/download/app-new.exe", sha256Hex(exe), int64(len(exe)), dir, "app-new.exe", func(pct int) {
		lastPct = pct
	})
	if err != nil {
		t.Fatalf("downloadAndVerify: %v", err)
	}
	if filepath.Base(path) != "app-new.exe" {
		t.Fatalf("unexpected path %s", path)
	}
	got, err := os.ReadFile(path)
	if err != nil || string(got) != string(exe) {
		t.Fatalf("file content mismatch err=%v", err)
	}
	if lastPct != 100 {
		t.Fatalf("progress tidak mencapai 100, terakhir %d", lastPct)
	}
}

func TestDownloadAndVerifyAcceptsSHAWhenManifestSizeWrong(t *testing.T) {
	// A wrong size field in the manifest must not block an update whose
	// bytes hash exactly to the manifest SHA256 (the size-mismatch class
	// of failure users hit when a seeded file and manifest disagreed).
	exe := []byte(strings.Repeat("bytes-exe-", 5000))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(exe)
	}))
	defer srv.Close()

	dir := t.TempDir()
	path, err := downloadAndVerify(context.Background(), srv.URL+"/app.exe", sha256Hex(exe), int64(len(exe))+999, dir, "app.exe", nil)
	if err != nil {
		t.Fatalf("SHA match harus diterima meski size manifest salah: %v", err)
	}
	if filepath.Base(path) != "app.exe" {
		t.Fatalf("unexpected path %s", path)
	}
}

func TestDownloadAndVerifyRejectsBadHash(t *testing.T) {
	exe := []byte("isi-asli")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(exe)
	}))
	defer srv.Close()

	dir := t.TempDir()
	_, err := downloadAndVerify(context.Background(), srv.URL+"/app.exe", sha256Hex([]byte("isi-lain")), int64(len(exe)), dir, "app.exe", nil)
	if err == nil {
		t.Fatal("hash mismatch harus error")
	}
	// File gagal verifikasi tidak boleh tertinggal.
	if _, statErr := os.Stat(filepath.Join(dir, "app.exe")); !os.IsNotExist(statErr) {
		t.Fatalf("file gagal verifikasi tertinggal: %v", statErr)
	}
	if _, statErr := os.Stat(filepath.Join(dir, "app.exe.download")); !os.IsNotExist(statErr) {
		t.Fatalf("file temp tertinggal: %v", statErr)
	}
}

func TestBuildInstallerScriptContent(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "jshowmanagement-desktop.exe")
	source := filepath.Join(dir, "JSHOWMANAGEMENT-Desktop-v0.2.0-windows-amd64.exe")
	path, err := buildInstallerScript(dir, target, source, 4242)
	if err != nil {
		t.Fatalf("buildInstallerScript: %v", err)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	s := string(content)
	for _, want := range []string{
		"$target = '" + target + "'",
		"$source = '" + source + "'",
		"$waitPid = 4242",
		".bak",
		"Start-Process -FilePath $target",
	} {
		if !strings.Contains(s, want) {
			t.Errorf("script tidak mengandung %q\n---\n%s", want, s)
		}
	}
}
