//go:build windows

package main

import (
	_ "embed"

	"github.com/getlantern/systray"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// tray.ico is a committed copy of the app icon (identical bytes to the
// canonical desktop/icon.ico staged into build/windows/icon.ico at build
// time; the embed must not point into gitignored build/ output).
//
//go:embed tray.ico
var trayIcon []byte

// startTray launches the system-tray icon in its own goroutine. The window
// hides to the tray on close (HideWindowOnClose in main.go), so the process
// — and with it the realtime socket and broadcast toasts — keeps running.
func startTray(app *App) {
	go func() {
		systray.Run(func() {
			if len(trayIcon) > 0 {
				systray.SetIcon(trayIcon)
			}
			systray.SetTitle("JSHOWMANAGEMENT")
			systray.SetTooltip("JSHOWMANAGEMENT — aplikasi tetap berjalan di latar belakang")

			openItem := systray.AddMenuItem("Buka JSHOWMANAGEMENT", "Tampilkan jendela aplikasi")
			systray.AddSeparator()
			quitItem := systray.AddMenuItem("Keluar", "Tutup aplikasi sepenuhnya")

			go func() {
				for {
					select {
					case <-openItem.ClickedCh:
						if app.ctx != nil {
							runtime.Show(app.ctx)
						}
					case <-quitItem.ClickedCh:
						if app.ctx != nil {
							runtime.Quit(app.ctx)
						}
						systray.Quit()
						return
					}
				}
			}()
		}, func() {})
	}()
}
