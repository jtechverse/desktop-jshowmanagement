//go:build !windows

package main

import "github.com/wailsapp/wails/v2/pkg/runtime"

func claimSingleInstance() bool { return true }

func listenSingleInstancePort(show func()) {}

func showAppWindow(a *App) {
	if a == nil || a.ctx == nil {
		return
	}
	runtime.Show(a.ctx)
	runtime.WindowUnminimise(a.ctx)
}
