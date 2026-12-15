//go:build windows

package main

import (
	"os"
	"strings"
	"testing"
)

func TestBuildBroadcastToastScript(t *testing.T) {
	s := buildBroadcastToastScript()
	for _, want := range []string{
		"param([string]$ExePath",
		"$Title",
		"$Message",
		"NotifyIcon",
		"ShowBalloonTip",
		"BalloonTipTitle = $Title",
		"BalloonTipText = $Message",
	} {
		if !strings.Contains(s, want) {
			t.Errorf("toast script tidak mengandung %q", want)
		}
	}
}

func TestBroadcastScriptPathWritesFile(t *testing.T) {
	path, err := broadcastScriptPath()
	if err != nil {
		t.Fatalf("broadcastScriptPath: %v", err)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(content), "ShowBalloonTip") {
		t.Fatal("script yang ditulis tidak mengandung ShowBalloonTip")
	}
}

func TestShowBroadcastNotificationSpawnsHelper(t *testing.T) {
	app := NewApp()
	// Spawns a detached PowerShell balloon tip; on a developer machine this
	// visibly pops a notification, which is the intended behavior.
	if err := app.ShowBroadcastNotification("Uji broadcast", "Pesan uji notifikasi tray."); err != nil {
		t.Fatalf("ShowBroadcastNotification: %v", err)
	}
}
