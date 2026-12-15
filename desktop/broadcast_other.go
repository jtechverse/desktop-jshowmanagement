//go:build !windows

package main

import "fmt"

// Native broadcast toasts are a Windows-shell feature; other platforms rely
// on the in-app frontend toast.
func (a *App) ShowBroadcastNotification(title string, message string) error {
	return fmt.Errorf("notifikasi native hanya didukung di Windows")
}
