//go:build windows

package main

import (
	"fmt"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// ShowBroadcastNotification pops a native Windows toast for a platform
// broadcast via the Wails notifications runtime (which internally uses
// go-toast's WinRT implementation with this app registered under the
// Wails app name — the toast carries this executable's icon). It works
// while the app window is hidden in the system tray because the Go
// process stays alive; the broadcast poller (broadcast_poll.go) is the
// only caller now.
func (a *App) ShowBroadcastNotification(title string, message string) error {
	if a.ctx == nil {
		return nil
	}
	a.notifyOnce.Do(func() {
		_ = runtime.InitializeNotifications(a.ctx)
	})
	if !runtime.IsNotificationAvailable(a.ctx) {
		return nil
	}
	return runtime.SendNotification(a.ctx, runtime.NotificationOptions{
		ID:    fmt.Sprintf("broadcast-%d", time.Now().UnixNano()),
		Title: title,
		Body:  message,
	})
}
