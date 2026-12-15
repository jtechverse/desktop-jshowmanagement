package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func writeSolidPNG(t *testing.T, path string, w, h int) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: 255, G: 106, B: 0, A: 255})
		}
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		t.Fatal(err)
	}
}

func TestStartPresentationPushesFramesToBackend(t *testing.T) {
	var sawAuth atomic.Value // string
	var sawSlideIndex atomic.Value
	var sawFrameMagic atomic.Value // []byte
	var actualFrames atomic.Int32
	var preloads atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth.Store(r.Header.Get("Authorization"))
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/rundowns/7/presentations":
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"id":42}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/rundowns/7/presentations/42/frame":
			if err := r.ParseMultipartForm(2 << 20); err != nil {
				t.Errorf("parse multipart: %v", err)
			}
			isPreload := r.FormValue("preload") == "1"
			if isPreload {
				preloads.Add(1)
			} else {
				actualFrames.Add(1)
				sawSlideIndex.Store(r.FormValue("slideIndex"))
			}
			file, _, err := r.FormFile("frame")
			if err != nil {
				t.Errorf("frame file: %v", err)
			} else {
				defer file.Close()
				data, _ := io.ReadAll(file)
				if len(data) > 2 {
					sawFrameMagic.Store(data[:2])
				}
			}
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"ok":true,"frameSeq":1,"slideIndex":0}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/rundowns/7/presentations/42/end":
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	// Slide advances are pushed by a background worker now — wait for the
	// condition instead of assuming a synchronous upload.
	waitForActual := func(want int32, wantSlide string) {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			if actualFrames.Load() >= want {
				if got, _ := sawSlideIndex.Load().(string); got == wantSlide {
					return
				}
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for actual frame slide=%s (frames=%d preloads=%d)", wantSlide, actualFrames.Load(), preloads.Load())
	}

	dir := t.TempDir()
	slide1 := filepath.Join(dir, "slide-000.png")
	slide2 := filepath.Join(dir, "slide-001.png")
	writeSolidPNG(t, slide1, 800, 450)
	writeSolidPNG(t, slide2, 800, 450)

	m := newPresentationManager()
	m.client = srv.Client()
	m.prep = &preparedDeck{title: "Deck Uji", sourceType: "pdf", files: []string{slide1, slide2}}
	app := &App{presentations: m}

	state, err := app.StartPresentation(7, srv.URL+"/api", "tok123")
	if err != nil {
		t.Fatalf("StartPresentation: %v", err)
	}
	if !state.Started || state.BackendID != 42 || state.Current != 0 {
		t.Fatalf("state=%+v", state)
	}
	if got, _ := sawAuth.Load().(string); got != "Bearer tok123" {
		t.Fatalf("auth header=%q", got)
	}
	waitForActual(1, "0")
	if magic, _ := sawFrameMagic.Load().([]byte); !bytes.Equal(magic, []byte{0xff, 0xd8}) {
		t.Fatalf("frame is not JPEG magic: %v", magic)
	}

	// Advancing returns immediately with the new index; the background
	// worker pushes the next slide frame (preload uploads don't count).
	state, err = app.NextSlide()
	if err != nil {
		t.Fatalf("NextSlide: %v", err)
	}
	if state.Current != 1 {
		t.Fatalf("after next: state=%+v", state)
	}
	waitForActual(2, "1")

	// EndPresentation must not deadlock with the worker running.
	if err := app.EndPresentation(); err != nil {
		t.Fatalf("EndPresentation: %v", err)
	}
}

func TestFrameBytesCachePerSlide(t *testing.T) {
	dir := t.TempDir()
	a := filepath.Join(dir, "a.png")
	b := filepath.Join(dir, "b.png")
	writeSolidPNG(t, a, 800, 450)
	writeSolidPNG(t, b, 800, 450)

	m := newPresentationManager()
	first, err := m.frameBytes(0, a)
	if err != nil {
		t.Fatal(err)
	}
	second, err := m.frameBytes(0, a)
	if err != nil {
		t.Fatal(err)
	}
	if &first[0] != &second[0] {
		t.Fatal("second frameBytes call did not hit the cache")
	}
	// A different slide index must not collide with the cached entry.
	other, err := m.frameBytes(1, b)
	if err != nil {
		t.Fatal(err)
	}
	if len(other) == 0 {
		t.Fatal("empty frame for slide 1")
	}
}
