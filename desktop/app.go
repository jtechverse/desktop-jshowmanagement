package main

import (
	"context"
	"runtime"
	"sync"
)

// Version is kept in sync with frontend/package.json for local builds.
// Release builds override it via ldflags (CI auto-update):
//   wails build -ldflags "-X main.Version=0.2.0"
var Version = "0.1.0"

// App is the Go shell around the embedded React application. The UI itself
// is the exact web build (single codebase, identical UX); this layer owns
// the native window and exposes small platform bindings to the frontend
// via window.go.main.App.
type App struct {
	ctx           context.Context
	resolume      *resolumeEngine
	presentations *presentationManager
	desktopAuth   *desktopAuthManager

	// Broadcast tray poller state (see broadcast_poll.go). The seen-set is
	// memory-only on purpose: still-active broadcasts re-toast on every
	// launch, and live ones toast as they arrive — even while the window
	// is hidden in the tray, where webview timers may be throttled.
	broadcastMu     sync.Mutex
	broadcastSeen   map[string]bool
	broadcastToken  string
	broadcastOnce   sync.Once
	notifyOnce      sync.Once
}

func NewApp() *App {
	return &App{
		resolume:      newResolumeEngine(resolumeStorePath(), udpOscSender{}),
		presentations: newPresentationManager(),
		desktopAuth:   newDesktopAuthManager(),
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	go a.resolume.run()
	go a.resolume.runFeedbackListener()
	startLocalDiscovery()
	listenSingleInstancePort(func() { showAppWindow(a) })
	a.broadcastOnce.Do(func() { go a.runBroadcastPoll() })
}

// AppInfo is returned to the frontend (Account page shows it when running
// inside the desktop shell).
type AppInfo struct {
	Version   string `json:"version"`
	Platform  string `json:"platform"`
	Arch      string `json:"arch"`
	GoVersion string `json:"goVersion"`
}

func (a *App) GetAppInfo() AppInfo {
	return AppInfo{
		Version:   Version,
		Platform:  runtime.GOOS,
		Arch:      runtime.GOARCH,
		GoVersion: runtime.Version(),
	}
}

func (a *App) GetPlatform() string {
	return runtime.GOOS
}
