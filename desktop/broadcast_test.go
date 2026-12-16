package main

import "testing"

// Without a live Wails frontend context (unit tests, early boot), the
// notification path must degrade to a no-op instead of panicking — the
// real send goes through runtime.SendNotification once the shell is up.
func TestShowBroadcastNotificationWithoutContextIsNoop(t *testing.T) {
	app := &App{}
	if err := app.ShowBroadcastNotification("Uji broadcast", "Pesan uji notifikasi tray."); err != nil {
		t.Fatalf("ShowBroadcastNotification tanpa konteks harus no-op, err=%v", err)
	}
}
