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
	"testing"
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
	var sawAuth string
	var sawSlideIndex string
	var sawFrameMagic []byte
	frames := 0

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth = r.Header.Get("Authorization")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/rundowns/7/presentations":
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"id":42}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/rundowns/7/presentations/42/frame":
			frames++
			if err := r.ParseMultipartForm(2 << 20); err != nil {
				t.Errorf("parse multipart: %v", err)
			}
			sawSlideIndex = r.FormValue("slideIndex")
			file, _, err := r.FormFile("frame")
			if err != nil {
				t.Errorf("frame file: %v", err)
			} else {
				defer file.Close()
				data, _ := io.ReadAll(file)
				if len(data) > 2 {
					sawFrameMagic = data[:2]
				}
			}
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"ok":true,"frameSeq":1,"slideIndex":0}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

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
	if sawAuth != "Bearer tok123" {
		t.Fatalf("auth header=%q", sawAuth)
	}
	if frames != 1 || sawSlideIndex != "0" {
		t.Fatalf("frames=%d slideIndex=%q", frames, sawSlideIndex)
	}
	if !bytes.Equal(sawFrameMagic, []byte{0xff, 0xd8}) {
		t.Fatalf("frame is not JPEG magic: %v", sawFrameMagic)
	}

	// Advancing pushes the next slide frame with the new index.
	state, err = app.NextSlide()
	if err != nil {
		t.Fatalf("NextSlide: %v", err)
	}
	if state.Current != 1 || frames != 2 || sawSlideIndex != "1" {
		t.Fatalf("after next: state=%+v frames=%d slideIndex=%q", state, frames, sawSlideIndex)
	}
}
