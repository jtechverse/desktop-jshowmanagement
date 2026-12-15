package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/image/draw"
)

// ---------------------------------------------------------------------------
// Presentation playback (desktop-only).
//
// Operator picks a .ppt/.pptx/.pdf file; the Go side renders every slide /
// page to an image (PowerPoint COM export for Office files, headless
// Chromium PDF viewer for PDFs), previews it locally, and on "start"
// creates a live presentation session on the backend and pushes the
// current slide frame to it. The backend relays the frame to the web app
// and stage monitors in real time (see backend modules/presentations).
// ---------------------------------------------------------------------------

type SlideInfo struct {
	Index int    `json:"index"`
	Label string `json:"label"`
}

type PreparedPresentation struct {
	Title      string      `json:"title"`
	SourceType string      `json:"sourceType"`
	SlideCount int         `json:"slideCount"`
	Slides     []SlideInfo `json:"slides"`
}

type PresentationState struct {
	Loaded     bool        `json:"loaded"`
	FileName   string      `json:"fileName"`
	SourceType string      `json:"sourceType"`
	SlideCount int         `json:"slideCount"`
	Current    int         `json:"current"`
	Started    bool        `json:"started"`
	RundownID  int         `json:"rundownId"`
	BackendID  int         `json:"backendId"`
	Title      string      `json:"title"`
	Slides     []SlideInfo `json:"slides"`
}

type preparedDeck struct {
	title      string
	sourceType string
	sourcePath string
	files      []string
	cacheDir   string
}

type deckMeta struct {
	Title      string   `json:"title"`
	SourceType string   `json:"sourceType"`
	Files      []string `json:"files"`
}

type presentationManager struct {
	mu        sync.Mutex
	cacheRoot string
	prep      *preparedDeck
	current   int
	backendID int
	rundownID int
	apiBase   string
	token     string
	client    *http.Client
	fullscreen bool
}

func newPresentationManager() *presentationManager {
	root, err := os.UserCacheDir()
	if err != nil || root == "" {
		root = os.TempDir()
	}
	return &presentationManager{
		cacheRoot: filepath.Join(root, "JSHOWMANAGEMENT", "presentations"),
		client:    &http.Client{Timeout: 20 * time.Second},
	}
}

func sourceTypeOf(path string) (string, error) {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".pptx":
		return "pptx", nil
	case ".ppt":
		return "ppt", nil
	case ".pdf":
		return "pdf", nil
	default:
		return "", fmt.Errorf("format file tidak didukung (pakai .ppt, .pptx, atau .pdf)")
	}
}

func deckCacheDir(sourcePath string) (string, error) {
	info, err := os.Stat(sourcePath)
	if err != nil {
		return "", err
	}
	key := fmt.Sprintf("%s|%d|%d", sourcePath, info.Size(), info.ModTime().UnixNano())
	sum := sha256.Sum256([]byte(key))
	return filepath.Join(newPresentationManager().cacheRoot, hex.EncodeToString(sum[:])[:16]), nil
}

func allFilesExist(files []string) bool {
	if len(files) == 0 {
		return false
	}
	for _, f := range files {
		if _, err := os.Stat(f); err != nil {
			return false
		}
	}
	return true
}

func (m *presentationManager) loadCached(sourcePath, sourceType string) (*preparedDeck, bool) {
	dir, err := deckCacheDir(sourcePath)
	if err != nil {
		return nil, false
	}
	data, err := os.ReadFile(filepath.Join(dir, "deck.json"))
	if err != nil {
		return nil, false
	}
	var meta deckMeta
	if json.Unmarshal(data, &meta) != nil || len(meta.Files) == 0 {
		return nil, false
	}
	if !allFilesExist(meta.Files) {
		return nil, false
	}
	return &preparedDeck{
		title:      meta.Title,
		sourceType: sourceType,
		sourcePath: sourcePath,
		files:      meta.Files,
		cacheDir:   dir,
	}, true
}

func (m *presentationManager) prepare(path string) (*preparedDeck, error) {
	sourceType, err := sourceTypeOf(path)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("file tidak dapat dibaca: %w", err)
	}
	if cached, ok := m.loadCached(path, sourceType); ok {
		return cached, nil
	}
	dir, err := deckCacheDir(path)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}

	var files []string
	switch sourceType {
	case "pdf":
		files, err = renderPDFSlides(path, dir)
	case "pptx", "ppt":
		files, err = exportPowerPointSlides(path, dir)
	}
	if err != nil {
		return nil, err
	}
	if len(files) == 0 {
		return nil, fmt.Errorf("tidak ada slide/halaman yang bisa dirender dari file ini")
	}

	deck := &preparedDeck{
		title:      strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)),
		sourceType: sourceType,
		sourcePath: path,
		files:      files,
		cacheDir:   dir,
	}
	metaData, _ := json.Marshal(deckMeta{Title: deck.title, SourceType: sourceType, Files: files})
	_ = os.WriteFile(filepath.Join(dir, "deck.json"), metaData, 0o644)
	return deck, nil
}

func (m *presentationManager) preparedSummaryLocked() PreparedPresentation {
	if m.prep == nil {
		return PreparedPresentation{}
	}
	slides := make([]SlideInfo, len(m.prep.files))
	for i := range m.prep.files {
		slides[i] = SlideInfo{Index: i, Label: fmt.Sprintf("Slide %d", i+1)}
	}
	return PreparedPresentation{
		Title:      m.prep.title,
		SourceType: m.prep.sourceType,
		SlideCount: len(m.prep.files),
		Slides:     slides,
	}
}

func (m *presentationManager) stateLocked() PresentationState {
	if m.prep == nil {
		return PresentationState{}
	}
	summary := m.preparedSummaryLocked()
	return PresentationState{
		Loaded:     true,
		FileName:   filepath.Base(m.prep.sourcePath),
		SourceType: m.prep.sourceType,
		SlideCount: len(m.prep.files),
		Current:    m.current,
		Started:    m.backendID > 0,
		RundownID:  m.rundownID,
		BackendID:  m.backendID,
		Title:      m.prep.title,
		Slides:     summary.Slides,
	}
}

// --- image helpers -----------------------------------------------------------

func resizeImageToJPEG(path string, maxWidth int, quality int) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	if err != nil {
		return nil, err
	}
	bounds := img.Bounds()
	w := bounds.Dx()
	if w > maxWidth && w > 0 {
		h := bounds.Dy() * maxWidth / w
		if h < 1 {
			h = 1
		}
		scaled := image.NewRGBA(image.Rect(0, 0, maxWidth, h))
		draw.CatmullRom.Scale(scaled, scaled.Bounds(), img, bounds, draw.Over, nil)
		img = scaled
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: quality}); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// --- backend sync -------------------------------------------------------------

func (m *presentationManager) backendURL(p string) string {
	return strings.TrimRight(m.apiBase, "/") + p
}

func (m *presentationManager) doJSON(method, url string, payload any, out any) error {
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(method, url, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+m.token)
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("backend menolak (%d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	if out != nil {
		return json.Unmarshal(body, out)
	}
	return nil
}

func (m *presentationManager) pushCurrentFrameLocked() error {
	if m.prep == nil || m.backendID == 0 {
		return fmt.Errorf("presentasi belum live")
	}
	file := m.prep.files[m.current]
	jpegBytes, err := resizeImageToJPEG(file, 1920, 82)
	if err != nil {
		return err
	}
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	_ = writer.WriteField("slideIndex", fmt.Sprintf("%d", m.current))
	part, err := writer.CreateFormFile("frame", "slide.jpg")
	if err != nil {
		return err
	}
	if _, err := part.Write(jpegBytes); err != nil {
		return err
	}
	if err := writer.Close(); err != nil {
		return err
	}

	url := m.backendURL(fmt.Sprintf("/rundowns/%d/presentations/%d/frame", m.rundownID, m.backendID))
	req, err := http.NewRequest(http.MethodPost, url, &body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+m.token)
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("gagal mengirim frame (%d): %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	return nil
}

// --- App bindings -------------------------------------------------------------

func (a *App) PickPresentationFile() (string, error) {
	return pickPresentationFile(a.ctx)
}

func (a *App) PreparePresentation(path string) (PreparedPresentation, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	if a.presentations.backendID > 0 {
		return PreparedPresentation{}, fmt.Errorf("akhiri presentasi yang sedang live sebelum menyiapkan file lain")
	}
	deck, err := a.presentations.prepare(path)
	if err != nil {
		return PreparedPresentation{}, err
	}
	a.presentations.prep = deck
	a.presentations.current = 0
	return a.presentations.preparedSummaryLocked(), nil
}

func (a *App) GetSlidePreview(index int) (string, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	if a.presentations.prep == nil {
		return "", fmt.Errorf("belum ada file yang disiapkan")
	}
	if index < 0 || index >= len(a.presentations.prep.files) {
		return "", fmt.Errorf("slide di luar jangkauan")
	}
	jpegBytes, err := resizeImageToJPEG(a.presentations.prep.files[index], 480, 72)
	if err != nil {
		return "", err
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(jpegBytes), nil
}

func (a *App) StartPresentation(rundownID int, apiBase string, accessToken string) (PresentationState, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	m := a.presentations
	if m.prep == nil {
		return PresentationState{}, fmt.Errorf("siapkan file presentasi terlebih dahulu")
	}
	if m.backendID > 0 {
		return m.stateLocked(), fmt.Errorf("presentasi sudah live")
	}
	if rundownID <= 0 {
		return PresentationState{}, fmt.Errorf("pilih rundown terlebih dahulu")
	}
	m.apiBase = strings.TrimRight(apiBase, "/")
	m.token = accessToken

	var created struct {
		ID int `json:"id"`
	}
	err := m.doJSON(http.MethodPost, m.backendURL(fmt.Sprintf("/rundowns/%d/presentations", rundownID)), map[string]any{
		"title":      m.prep.title,
		"sourceType": m.prep.sourceType,
		"slideCount": len(m.prep.files),
	}, &created)
	if err != nil {
		return PresentationState{}, err
	}
	m.backendID = created.ID
	m.rundownID = rundownID

	if err := m.pushCurrentFrameLocked(); err != nil {
		return m.stateLocked(), fmt.Errorf("presentasi live di backend, tetapi frame pertama gagal terkirim: %w", err)
	}
	return m.stateLocked(), nil
}

func (a *App) SetPresentationToken(accessToken string) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	if accessToken != "" {
		a.presentations.token = accessToken
	}
}

func (a *App) ShowSlide(index int) (PresentationState, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	m := a.presentations
	if m.prep == nil {
		return PresentationState{}, fmt.Errorf("belum ada file yang disiapkan")
	}
	if index < 0 || index >= len(m.prep.files) {
		return m.stateLocked(), fmt.Errorf("slide di luar jangkauan")
	}
	m.current = index
	if m.backendID > 0 {
		if err := m.pushCurrentFrameLocked(); err != nil {
			return m.stateLocked(), err
		}
	}
	return m.stateLocked(), nil
}

func (a *App) NextSlide() (PresentationState, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	m := a.presentations
	if m.prep == nil {
		return PresentationState{}, fmt.Errorf("belum ada file yang disiapkan")
	}
	if m.current >= len(m.prep.files)-1 {
		return m.stateLocked(), fmt.Errorf("sudah di slide terakhir")
	}
	m.current++
	if m.backendID > 0 {
		if err := m.pushCurrentFrameLocked(); err != nil {
			return m.stateLocked(), err
		}
	}
	return m.stateLocked(), nil
}

func (a *App) PrevSlide() (PresentationState, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	m := a.presentations
	if m.prep == nil {
		return PresentationState{}, fmt.Errorf("belum ada file yang disiapkan")
	}
	if m.current <= 0 {
		return m.stateLocked(), fmt.Errorf("sudah di slide pertama")
	}
	m.current--
	if m.backendID > 0 {
		if err := m.pushCurrentFrameLocked(); err != nil {
			return m.stateLocked(), err
		}
	}
	return m.stateLocked(), nil
}

func (a *App) EndPresentation() error {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	m := a.presentations
	if m.backendID == 0 {
		return nil
	}
	backendID := m.backendID
	rundownID := m.rundownID
	m.backendID = 0
	m.rundownID = 0
	return m.doJSON(http.MethodPost, m.backendURL(fmt.Sprintf("/rundowns/%d/presentations/%d/end", rundownID, backendID)), map[string]any{}, nil)
}

func (a *App) GetPresentationState() PresentationState {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	return a.presentations.stateLocked()
}

func (a *App) ToggleFullscreen() {
	a.presentations.mu.Lock()
	a.presentations.fullscreen = !a.presentations.fullscreen
	full := a.presentations.fullscreen
	a.presentations.mu.Unlock()
	toggleFullscreen(a.ctx, full)
}
