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
	// Resumed is true only on the state returned by ResumePresentation when
	// a previous live session was recovered after a restart/crash.
	Resumed bool `json:"resumed,omitempty"`
}

// persistedPresentationSession is the on-disk crash-recovery record: enough
// to re-attach to a still-live backend presentation after the desktop app
// is closed abruptly or crashes. Written on start and on every slide
// change, cleared when the presentation ends cleanly.
type persistedPresentationSession struct {
	BackendID  int    `json:"backendId"`
	RundownID  int    `json:"rundownId"`
	SourcePath string `json:"sourcePath"`
	Current    int    `json:"current"`
	SlideCount int    `json:"slideCount"`
	ApiBase    string `json:"apiBase"`
}

type preparedDeck struct {
	title      string
	sourceType string
	sourcePath string
	// frames holds the rendered slide JPEGs in memory (also persisted
	// encrypted in the data container for restart reuse).
	frames   [][]byte
	cacheKey string
}

type deckMeta struct {
	Title      string   `json:"title"`
	SourceType string   `json:"sourceType"`
	Files      []string `json:"files"`
}

type presentationManager struct {
	mu        sync.Mutex
	store     kvStore
	prep      *preparedDeck
	current   int
	backendID int
	rundownID int
	apiBase   string
	token     string
	client    *http.Client
	fullscreen bool

	// Encoded-image caches, guarded by encodeMu (never held while mu is
	// acquired — lock order is mu -> encodeMu). Encoding a 1920px slide
	// takes ~150ms on modest hardware; caching makes repeat pushes and
	// operator previews effectively free.
	encodeMu     sync.Mutex
	frameCache   map[int][]byte
	previewCache map[int]string

	// Async frame-push pipeline: slide changes enqueue the newest frame
	// and return immediately; a worker encodes/uploads it in the
	// background and pre-uploads neighboring slides so the next advance
	// is already on the server. pushGen/pushCh are guarded by mu.
	pushGen uint64
	pushCh  chan pushRequest
}

func newPresentationManager() *presentationManager {
	return &presentationManager{
		store:        sharedStore(),
		frameCache:   map[int][]byte{},
		previewCache: map[int]string{},
		client: &http.Client{
			Timeout: 20 * time.Second,
			Transport: &http.Transport{
				Proxy:                 http.ProxyFromEnvironment,
				MaxIdleConns:          10,
				MaxIdleConnsPerHost:   4,
				IdleConnTimeout:       90 * time.Second,
				ForceAttemptHTTP2:     true,
				TLSHandshakeTimeout:   10 * time.Second,
				ExpectContinueTimeout: time.Second,
			},
		},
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

func deckCacheKey(sourcePath string) (string, error) {
	info, err := os.Stat(sourcePath)
	if err != nil {
		return "", err
	}
	key := fmt.Sprintf("%s|%d|%d", sourcePath, info.Size(), info.ModTime().UnixNano())
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])[:16], nil
}

func (m *presentationManager) loadCached(sourcePath, sourceType string) (*preparedDeck, bool) {
	key, err := deckCacheKey(sourcePath)
	if err != nil || m.store == nil {
		return nil, false
	}
	data, ok := m.store.Get("decks/" + key + "/deck.json")
	if !ok {
		return nil, false
	}
	var meta deckMeta
	if json.Unmarshal(data, &meta) != nil || len(meta.Files) == 0 {
		return nil, false
	}
	frames := make([][]byte, 0, len(meta.Files))
	for _, name := range meta.Files {
		frame, ok := m.store.Get("decks/" + key + "/" + filepath.Base(name))
		if !ok {
			return nil, false
		}
		frames = append(frames, frame)
	}
	return &preparedDeck{
		title:      meta.Title,
		sourceType: sourceType,
		sourcePath: sourcePath,
		frames:     frames,
		cacheKey:   key,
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
	key, err := deckCacheKey(path)
	if err != nil {
		return nil, err
	}
	// Render into a scratch temp dir (renderers work with real paths),
	// then keep the frames in memory + encrypted container only.
	dir, err := os.MkdirTemp("", "jshow-deck-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)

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
	frames := make([][]byte, 0, len(files))
	basenames := make([]string, 0, len(files))
	entries := map[string][]byte{}
	for _, f := range files {
		data, rerr := os.ReadFile(f)
		if rerr != nil {
			return nil, rerr
		}
		frames = append(frames, data)
		base := filepath.Base(f)
		basenames = append(basenames, base)
		entries["decks/"+key+"/"+base] = data
	}
	deck := &preparedDeck{
		title:      strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)),
		sourceType: sourceType,
		sourcePath: path,
		frames:     frames,
		cacheKey:   key,
	}
	metaData, _ := json.Marshal(deckMeta{Title: deck.title, SourceType: sourceType, Files: basenames})
	entries["decks/"+key+"/deck.json"] = metaData
	if m.store != nil {
		_ = m.store.PutMany(entries)
	}
	return deck, nil
}

func (m *presentationManager) preparedSummaryLocked() PreparedPresentation {
	if m.prep == nil {
		return PreparedPresentation{}
	}
	slides := make([]SlideInfo, len(m.prep.frames))
	for i := range m.prep.frames {
		slides[i] = SlideInfo{Index: i, Label: fmt.Sprintf("Slide %d", i+1)}
	}
	return PreparedPresentation{
		Title:      m.prep.title,
		SourceType: m.prep.sourceType,
		SlideCount: len(m.prep.frames),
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
		SlideCount: len(m.prep.frames),
		Current:    m.current,
		Started:    m.backendID > 0,
		RundownID:  m.rundownID,
		BackendID:  m.backendID,
		Title:      m.prep.title,
		Slides:     summary.Slides,
	}
}

// --- image helpers -----------------------------------------------------------

func resizeImageBytesToJPEG(data []byte, maxWidth int, quality int) ([]byte, error) {
	img, _, err := image.Decode(bytes.NewReader(data))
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

func (m *presentationManager) getJSON(url string, out any) error {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return err
	}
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

// --- crash-recovery persistence -------------------------------------------------



// savePersistedLocked records the live session for crash recovery. Caller
// must hold mu. No-ops unless a presentation is live.
func (m *presentationManager) savePersistedLocked() {
	if m.prep == nil || m.backendID == 0 {
		return
	}
	sess := persistedPresentationSession{
		BackendID:  m.backendID,
		RundownID:  m.rundownID,
		SourcePath: m.prep.sourcePath,
		Current:    m.current,
		SlideCount: len(m.prep.frames),
		ApiBase:    m.apiBase,
	}
	data, err := json.Marshal(sess)
	if err != nil {
		return
	}
	if m.store != nil {
		_ = m.store.Put("presentation-session.json", data)
	}
}

func (m *presentationManager) loadPersistedSession() (persistedPresentationSession, bool) {
	var data []byte
	if m.store != nil {
		if stored, ok := m.store.Get("presentation-session.json"); ok {
			data = stored
		}
	}
	if len(data) == 0 {
		return persistedPresentationSession{}, false
	}
	var sess persistedPresentationSession
	if json.Unmarshal(data, &sess) != nil || sess.BackendID <= 0 || sess.RundownID <= 0 || sess.SourcePath == "" {
		return persistedPresentationSession{}, false
	}
	return sess, true
}

func (m *presentationManager) clearPersistedSession() {
	if m.store != nil {
		_ = m.store.Delete("presentation-session.json")
	}
}

// frameTarget is an immutable snapshot of where/how to push a frame, taken
// under mu so uploads never need to hold the manager lock during network I/O.
type frameTarget struct {
	apiBase   string
	token     string
	rundownID int
	backendID int
}

func (m *presentationManager) targetLocked() frameTarget {
	return frameTarget{apiBase: m.apiBase, token: m.token, rundownID: m.rundownID, backendID: m.backendID}
}

func (m *presentationManager) uploadFrame(target frameTarget, slideIndex int, jpegBytes []byte, preload bool) error {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	_ = writer.WriteField("slideIndex", fmt.Sprintf("%d", slideIndex))
	if preload {
		_ = writer.WriteField("preload", "1")
	}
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

	url := strings.TrimRight(target.apiBase, "/") + fmt.Sprintf("/rundowns/%d/presentations/%d/frame", target.rundownID, target.backendID)
	req, err := http.NewRequest(http.MethodPost, url, &body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+target.token)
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

// frameBytes returns the cached 1920px JPEG for a slide, encoding it once.
func (m *presentationManager) frameBytes(index int, frames [][]byte) ([]byte, error) {
	m.encodeMu.Lock()
	defer m.encodeMu.Unlock()
	if m.frameCache == nil {
		m.frameCache = map[int][]byte{}
	}
	if b, ok := m.frameCache[index]; ok {
		return b, nil
	}
	if index < 0 || index >= len(frames) {
		return nil, fmt.Errorf("slide di luar jangkauan")
	}
	b, err := resizeImageBytesToJPEG(frames[index], 1920, 82)
	if err != nil {
		return nil, err
	}
	m.frameCache[index] = b
	return b, nil
}

// previewDataURL returns the cached 480px operator-preview data URL.
func (m *presentationManager) previewDataURL(index int, frames [][]byte) (string, error) {
	m.encodeMu.Lock()
	defer m.encodeMu.Unlock()
	if m.previewCache == nil {
		m.previewCache = map[int]string{}
	}
	if u, ok := m.previewCache[index]; ok {
		return u, nil
	}
	if index < 0 || index >= len(frames) {
		return "", fmt.Errorf("slide di luar jangkauan")
	}
	jpegBytes, err := resizeImageBytesToJPEG(frames[index], 480, 72)
	if err != nil {
		return "", err
	}
	u := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(jpegBytes)
	m.previewCache[index] = u
	return u, nil
}

func (m *presentationManager) pushCurrentFrameLocked() error {
	if m.prep == nil || m.backendID == 0 {
		return fmt.Errorf("presentasi belum live")
	}
	index := m.current
	jpegBytes, err := m.frameBytes(index, m.prep.frames)
	if err != nil {
		return err
	}
	return m.uploadFrame(m.targetLocked(), index, jpegBytes, false)
}

// pushRequest is one slide change waiting for the push worker.
type pushRequest struct {
	gen        uint64
	slideIndex int
	frames     [][]byte
	backendID  int
}

// startPushWorkerLocked launches the single background push worker (once).
func (m *presentationManager) startPushWorkerLocked() {
	if m.pushCh != nil {
		return
	}
	m.pushCh = make(chan pushRequest, 1)
	go m.pushWorker(m.pushCh)
}

// enqueuePushLocked records the current slide for background upload,
// replacing any not-yet-started request — rapid Next clicks coalesce to
// the newest slide instead of queueing (and stacking delay) behind each.
func (m *presentationManager) enqueuePushLocked() {
	if m.backendID == 0 || m.prep == nil || m.pushCh == nil {
		return
	}
	m.pushGen++
	req := pushRequest{gen: m.pushGen, slideIndex: m.current, frames: m.prep.frames, backendID: m.backendID}
	select {
	case m.pushCh <- req:
	default:
		select {
		case <-m.pushCh:
		default:
		}
		select {
		case m.pushCh <- req:
		default:
		}
	}
}

func (m *presentationManager) pushWorker(ch <-chan pushRequest) {
	for req := range ch {
		// Drain any newer pending requests: only the newest slide matters.
	drain:
		for {
			select {
			case newer, ok := <-ch:
				if !ok {
					break drain
				}
				if newer.gen > req.gen {
					req = newer
				}
			default:
				break drain
			}
		}
		m.pushOne(req)
	}
}

func (m *presentationManager) pushOne(req pushRequest) {
	jpegBytes, err := m.frameBytes(req.slideIndex, req.frames)
	if err != nil {
		return
	}
	m.mu.Lock()
	if m.backendID != req.backendID || m.prep == nil || req.slideIndex >= len(m.prep.frames) {
		m.mu.Unlock()
		return
	}
	target := m.targetLocked() // fresh token snapshot (access tokens rotate)
	m.mu.Unlock()
	if err := m.uploadFrame(target, req.slideIndex, jpegBytes, false); err != nil {
		return
	}
	m.preloadNeighbors(req.slideIndex)
}

// preloadNeighbors uploads the previous/next slide frames with preload=1 so
// the backend can serve them instantly when the operator advances. Encoding
// goes through the shared cache, so this also warms the frame cache.
func (m *presentationManager) preloadNeighbors(current int) {
	m.mu.Lock()
	if m.prep == nil || m.backendID == 0 {
		m.mu.Unlock()
		return
	}
	target := m.targetLocked()
	frames := m.prep.frames
	m.mu.Unlock()
	for _, idx := range []int{current + 1, current - 1} {
		if idx < 0 || idx >= len(frames) {
			continue
		}
		b, err := m.frameBytes(idx, frames)
		if err != nil {
			continue
		}
		_ = m.uploadFrame(target, idx, b, true)
	}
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
	// New deck: encoded bytes keyed by slide index would be stale.
	a.presentations.encodeMu.Lock()
	a.presentations.frameCache = map[int][]byte{}
	a.presentations.previewCache = map[int]string{}
	a.presentations.encodeMu.Unlock()
	return a.presentations.preparedSummaryLocked(), nil
}

func (a *App) GetSlidePreview(index int) (string, error) {
	a.presentations.mu.Lock()
	if a.presentations.prep == nil {
		a.presentations.mu.Unlock()
		return "", fmt.Errorf("belum ada file yang disiapkan")
	}
	if index < 0 || index >= len(a.presentations.prep.frames) {
		a.presentations.mu.Unlock()
		return "", fmt.Errorf("slide di luar jangkauan")
	}
	frames := a.presentations.prep.frames
	a.presentations.mu.Unlock()
	// Encode outside mu (cached after first use) so previews never block
	// slide changes behind the manager lock.
	return a.presentations.previewDataURL(index, frames)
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
		"slideCount": len(m.prep.frames),
	}, &created)
	if err != nil {
		return PresentationState{}, err
	}
	m.backendID = created.ID
	m.rundownID = rundownID
	// Persist immediately: even if the first frame push fails (or the app
	// dies right after), ResumePresentation can re-attach to this session.
	m.savePersistedLocked()

	if err := m.pushCurrentFrameLocked(); err != nil {
		return m.stateLocked(), fmt.Errorf("presentasi live di backend, tetapi frame pertama gagal terkirim: %w", err)
	}
	// First frame is confirmed on the server; everything after this goes
	// through the background worker so slide changes return instantly.
	m.startPushWorkerLocked()
	go m.preloadNeighbors(m.current)
	return m.stateLocked(), nil
}

// ResumePresentation re-attaches to a still-live backend presentation left
// behind by a previous app run (window closed for good, crash, kill). The
// persisted session record (written on start and every slide change) names
// the backend presentation; the deck is re-prepared from its on-disk slide
// cache, the saved slide becomes current again, its frame is re-pushed by
// the background worker, and neighbors are preloaded — monitors resume
// showing the deck without the operator starting over. If the backend
// session is gone (or was ended/deleted elsewhere) the record is cleared
// and the current (not-started) state is returned without error.
func (a *App) ResumePresentation(apiBase string, accessToken string) (PresentationState, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	m := a.presentations
	if m.backendID > 0 {
		// Already live in this process (e.g. app was only hidden to tray).
		return m.stateLocked(), nil
	}
	sess, ok := m.loadPersistedSession()
	if !ok {
		return m.stateLocked(), nil
	}
	if accessToken == "" {
		return m.stateLocked(), fmt.Errorf("sesi login tidak ditemukan. Masuk lagi ya.")
	}
	m.apiBase = strings.TrimRight(apiBase, "/")
	if m.apiBase == "" {
		m.apiBase = strings.TrimRight(sess.ApiBase, "/")
	}
	m.token = accessToken

	var current struct {
		Presentation *struct {
			ID                int    `json:"id"`
			Status            string `json:"status"`
			CurrentSlideIndex int    `json:"currentSlideIndex"`
		} `json:"presentation"`
	}
	err := m.getJSON(m.backendURL(fmt.Sprintf("/rundowns/%d/presentations/current", sess.RundownID)), &current)
	if err != nil || current.Presentation == nil || current.Presentation.ID != sess.BackendID || current.Presentation.Status != "live" {
		// Backend no longer has this session (ended, deleted, or the row was
		// cleaned up): drop the stale recovery record and stay not-started.
		m.clearPersistedSession()
		return m.stateLocked(), nil
	}

	deck, err := m.prepare(sess.SourcePath)
	if err != nil {
		// Keep the record: restoring the source file and reopening the page
		// retries the resume. Nothing is live in this process yet.
		return m.stateLocked(), fmt.Errorf("sesi presentasi lama masih live di server, tetapi file sumber tidak bisa disiapkan lagi (%s): %w", sess.SourcePath, err)
	}
	m.prep = deck
	m.encodeMu.Lock()
	m.frameCache = map[int][]byte{}
	m.previewCache = map[int]string{}
	m.encodeMu.Unlock()
	m.current = sess.Current
	if m.current < 0 {
		m.current = 0
	}
	if m.current >= len(deck.frames) {
		m.current = len(deck.frames) - 1
	}
	m.backendID = sess.BackendID
	m.rundownID = sess.RundownID
	m.savePersistedLocked()

	m.startPushWorkerLocked()
	m.enqueuePushLocked() // re-push the recovered slide frame via the worker
	go m.preloadNeighbors(m.current)

	st := m.stateLocked()
	st.Resumed = true
	return st, nil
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
	if index < 0 || index >= len(m.prep.frames) {
		return m.stateLocked(), fmt.Errorf("slide di luar jangkauan")
	}
	m.current = index
	// Background worker uploads (and preloads neighbors); returning now
	// keeps the operator UI responsive and lets rapid advances coalesce.
	m.enqueuePushLocked()
	m.savePersistedLocked()
	return m.stateLocked(), nil
}

func (a *App) NextSlide() (PresentationState, error) {
	a.presentations.mu.Lock()
	defer a.presentations.mu.Unlock()
	m := a.presentations
	if m.prep == nil {
		return PresentationState{}, fmt.Errorf("belum ada file yang disiapkan")
	}
	if m.current >= len(m.prep.frames)-1 {
		return m.stateLocked(), fmt.Errorf("sudah di slide terakhir")
	}
	m.current++
	m.enqueuePushLocked()
	m.savePersistedLocked()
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
	m.enqueuePushLocked()
	m.savePersistedLocked()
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
	// Stop the push worker: pending requests are dropped, an in-flight
	// upload may still land but the backend rejects frames for ended
	// presentations.
	if m.pushCh != nil {
		close(m.pushCh)
		m.pushCh = nil
	}
	if err := m.doJSON(http.MethodPost, m.backendURL(fmt.Sprintf("/rundowns/%d/presentations/%d/end", rundownID, backendID)), map[string]any{}, nil); err != nil {
		return err
	}
	// Clean end: no crash-recovery record may resurrect this session.
	m.clearPersistedSession()
	return nil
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
