//go:build !windows

package main

// System tray is a Windows-shell feature of the desktop app; other platforms
// run windowed only (the window close button quits as usual).
func startTray(app *App) {}
