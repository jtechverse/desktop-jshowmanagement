package main

import (
	"archive/zip"
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/windows"
)

// Single-file encrypted data container for the desktop app.
//
// All persisted app data (auth session blob, Resolume settings +
// mappings, presentation session + rendered deck frames) lives in ONE
// file — data.jshow in the JSHOWMANAGEMENT config dir — instead of
// scattered JSON/JPG files. The container is a ZIP archive encrypted
// with AES-256-GCM; the 32-byte key is random per install and stored
// DPAPI-wrapped (per-user) in the container header, so the archive is
// only readable by the same Windows user on this machine:
//
//	[JSMDC1\n][uint16 BE wrapped-key length][DPAPI key blob][nonce||ciphertext(zip)]
//
// Entries are loaded into memory at first use and every mutation
// rewrites the archive atomically (temp+rename). Legacy scattered
// files are imported on first load and deleted afterwards. The only
// plain files that can still exist transiently are the user's own
// presentation SOURCE files (wherever the user keeps them — the app
// never copies them) and the OTA installer download in the temp dir.

var appDataEntropy = []byte("JSHOWMANAGEMENT/app-data/v1")

const containerMagic = "JSMDC1\n"

type kvStore interface {
	Get(name string) ([]byte, bool)
	Put(name string, data []byte) error
	PutMany(entries map[string][]byte) error
	Delete(name string) error
}

// memKVStore is the test double (and the fallback shape used by unit
// tests that override a manager's store).
type memKVStore struct {
	mu sync.Mutex
	m  map[string][]byte
}

func newMemKVStore() *memKVStore { return &memKVStore{m: map[string][]byte{}} }

func (s *memKVStore) Get(name string) ([]byte, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.m[name]
	if !ok {
		return nil, false
	}
	return append([]byte(nil), v...), true
}

func (s *memKVStore) Put(name string, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.m[name] = append([]byte(nil), data...)
	return nil
}

func (s *memKVStore) PutMany(entries map[string][]byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range entries {
		s.m[k] = append([]byte(nil), v...)
	}
	return nil
}

func (s *memKVStore) Delete(name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.m, name)
	return nil
}

type containerStore struct {
	mu      sync.Mutex
	path    string
	key     []byte
	keyBlob []byte
	entries map[string][]byte
	loaded  bool
}

var (
	sharedStoreOnce sync.Once
	sharedStoreInst *containerStore
)

// sharedStore returns the process-wide container store (lazy-loaded on
// first actual use so tests constructing managers never touch disk
// unless they actually operate).
func sharedStore() *containerStore {
	sharedStoreOnce.Do(func() {
		dir, err := os.UserConfigDir()
		if err != nil || dir == "" {
			dir = os.TempDir()
		}
		sharedStoreInst = &containerStore{
			path:    filepath.Join(dir, "JSHOWMANAGEMENT", "data.jshow"),
			entries: map[string][]byte{},
		}
	})
	return sharedStoreInst
}

func dpapiProtectKey(key []byte) ([]byte, error) {
	namePtr, err := windows.UTF16PtrFromString("JSHOWMANAGEMENT app data")
	if err != nil {
		return nil, err
	}
	var out windows.DataBlob
	if err := windows.CryptProtectData(blobFromBytes(key), namePtr, blobFromBytes(appDataEntropy), 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, err
	}
	return bytesFromBlob(out), nil
}

func dpapiUnprotectKey(blob []byte) ([]byte, error) {
	var namePtr *uint16
	var out windows.DataBlob
	if err := windows.CryptUnprotectData(blobFromBytes(blob), &namePtr, blobFromBytes(appDataEntropy), 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, err
	}
	return bytesFromBlob(out), nil
}

func (s *containerStore) ensureLoadedLocked() error {
	if s.loaded {
		return nil
	}
	s.loaded = true
	raw, err := os.ReadFile(s.path)
	if err != nil {
		// Fresh install (or pre-container legacy-only data): mint a key
		// and import any legacy scattered files.
		s.key = make([]byte, 32)
		if _, rerr := rand.Read(s.key); rerr != nil {
			return rerr
		}
		s.entries = map[string][]byte{}
		s.importLegacyLocked()
		return s.saveLocked()
	}
	if len(raw) < len(containerMagic)+2 {
		return fmt.Errorf("data.jshow rusak (terlalu pendek)")
	}
	if string(raw[:len(containerMagic)]) != containerMagic {
		return fmt.Errorf("data.jshow rusak (magic tidak cocok)")
	}
	rest := raw[len(containerMagic):]
	keyLen := int(binary.BigEndian.Uint16(rest[:2]))
	rest = rest[2:]
	if len(rest) < keyLen {
		return fmt.Errorf("data.jshow rusak (header kunci)")
	}
	s.keyBlob = append([]byte(nil), rest[:keyLen]...)
	ct := rest[keyLen:]
	key, uerr := dpapiUnprotectKey(s.keyBlob)
	if uerr != nil {
		return fmt.Errorf("tidak bisa membuka kunci data.jshow: %w", uerr)
	}
	s.key = key
	zipBytes, derr := decryptContainerBytes(key, ct)
	if derr != nil {
		return fmt.Errorf("mendekripsi data.jshow: %w", derr)
	}
	zr, zerr := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if zerr != nil {
		return fmt.Errorf("arsip data.jshow rusak: %w", zerr)
	}
	s.entries = map[string][]byte{}
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		rc, ferr := f.Open()
		if ferr != nil {
			return ferr
		}
		data, rerr := io.ReadAll(rc)
		rc.Close()
		if rerr != nil {
			return rerr
		}
		s.entries[f.Name] = data
	}
	return nil
}

func decryptContainerBytes(key, ct []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(ct) < gcm.NonceSize() {
		return nil, fmt.Errorf("ciphertext terlalu pendek")
	}
	return gcm.Open(nil, ct[:gcm.NonceSize()], ct[gcm.NonceSize():], nil)
}

func encryptContainerBytes(key, zipBytes []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, zipBytes, nil), nil
}

func (s *containerStore) saveLocked() error {
	if s.keyBlob == nil {
		blob, err := dpapiProtectKey(s.key)
		if err != nil {
			return err
		}
		s.keyBlob = blob
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	names := make([]string, 0, len(s.entries))
	for name := range s.entries {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		if _, err := w.Write(s.entries[name]); err != nil {
			return err
		}
	}
	if err := zw.Close(); err != nil {
		return err
	}
	ct, err := encryptContainerBytes(s.key, buf.Bytes())
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	var out bytes.Buffer
	out.WriteString(containerMagic)
	var lenBuf [2]byte
	binary.BigEndian.PutUint16(lenBuf[:], uint16(len(s.keyBlob)))
	out.Write(lenBuf[:])
	out.Write(s.keyBlob)
	out.Write(ct)
	tmp := fmt.Sprintf("%s.%d.tmp", s.path, time.Now().UnixNano())
	if err := os.WriteFile(tmp, out.Bytes(), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// importLegacyLocked copies pre-container scattered files into the
// container (first load only). Legacy files are deleted after the
// container save that follows in ensureLoadedLocked.
func (s *containerStore) importLegacyLocked() {
	configDir, err := os.UserConfigDir()
	if err != nil || configDir == "" {
		return
	}
	var legacy []string
	importFile := func(src, entry string) {
		data, err := os.ReadFile(src)
		if err != nil {
			return
		}
		s.entries[entry] = data
		legacy = append(legacy, src)
	}
	base := filepath.Join(configDir, "JSHOWMANAGEMENT")
	importFile(filepath.Join(base, "desktop-session.json"), "desktop-session.json")
	importFile(filepath.Join(base, "resolume.json"), "resolume.json")

	cacheRoot, cerr := os.UserCacheDir()
	if cerr == nil && cacheRoot != "" {
		presRoot := filepath.Join(cacheRoot, "JSHOWMANAGEMENT", "presentations")
		importFile(filepath.Join(presRoot, "session.json"), "presentation-session.json")
		entries, _ := os.ReadDir(presRoot)
		for _, e := range entries {
			if !e.IsDir() {
				continue
			}
			deckDir := filepath.Join(presRoot, e.Name())
			files, _ := os.ReadDir(deckDir)
			for _, f := range files {
				if f.IsDir() {
					continue
				}
				importFile(filepath.Join(deckDir, f.Name()), "decks/"+e.Name()+"/"+f.Name())
			}
			legacy = append(legacy, deckDir)
		}
		legacy = append(legacy, presRoot)
	}
	// Persist first, then remove the legacy originals.
	if err := s.saveLocked(); err != nil {
		return
	}
	// Convert legacy deck.json (absolute frame paths) to basenames so
	// loadCached resolves entries inside the container.
	for name, data := range s.entries {
		if strings.HasSuffix(name, "/deck.json") {
			s.entries[name] = rewriteDeckMetaBasenames(data)
		}
	}
	_ = s.saveLocked()
	for _, p := range legacy {
		_ = os.RemoveAll(p)
	}
}

func rewriteDeckMetaBasenames(data []byte) []byte {
	var meta map[string]any
	if err := json.Unmarshal(data, &meta); err != nil {
		return data
	}
	filesRaw, _ := meta["files"].([]any)
	for i, fv := range filesRaw {
		if s, ok := fv.(string); ok {
			filesRaw[i] = filepath.Base(s)
		}
	}
	meta["files"] = filesRaw
	out, err := json.Marshal(meta)
	if err != nil {
		return data
	}
	return out
}

func (s *containerStore) Get(name string) ([]byte, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return nil, false
	}
	v, ok := s.entries[name]
	if !ok {
		return nil, false
	}
	return append([]byte(nil), v...), true
}

func (s *containerStore) Put(name string, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return err
	}
	s.entries[name] = append([]byte(nil), data...)
	return s.saveLocked()
}

func (s *containerStore) PutMany(entries map[string][]byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return err
	}
	for k, v := range entries {
		s.entries[k] = append([]byte(nil), v...)
	}
	return s.saveLocked()
}

func (s *containerStore) Delete(name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return err
	}
	delete(s.entries, name)
	return s.saveLocked()
}
