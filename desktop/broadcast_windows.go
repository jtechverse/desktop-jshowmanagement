//go:build windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
)

// buildBroadcastToastScript returns the PowerShell helper that shows a
// Windows balloon-tip notification from the tray area. A NotifyIcon balloon
// works for unregistered processes (unlike WinRT toasts, which need an
// AppUserModelID registration) and appears even while the app window is
// hidden in the system tray.
func buildBroadcastToastScript() string {
	return `param([string]$ExePath = '', [string]$Title = '', [string]$Message = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$notify = New-Object System.Windows.Forms.NotifyIcon
try {
    if ($ExePath -and (Test-Path -LiteralPath $ExePath)) {
        $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($ExePath)
        if ($icon) { $notify.Icon = $icon }
    }
    if (-not $notify.Icon) {
        $notify.Icon = [System.Drawing.SystemIcons]::Information
    }
    $notify.Visible = $true
    $notify.BalloonTipTitle = $Title
    $notify.BalloonTipText = $Message
    $notify.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info
    $notify.ShowBalloonTip(8000)
    Start-Sleep -Seconds 9
} finally {
    $notify.Dispose()
}
`
}

func broadcastScriptPath() (string, error) {
	dir := filepath.Join(os.TempDir(), "JSHOWMANAGEMENT")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	path := filepath.Join(dir, "broadcast-toast.ps1")
	if err := os.WriteFile(path, []byte(buildBroadcastToastScript()), 0o644); err != nil {
		return "", err
	}
	return path, nil
}

// ShowBroadcastNotification pops a native Windows notification for a platform
// broadcast. It works while the app window is hidden in the system tray
// because the Go process (and this detached helper) stays alive.
func (a *App) ShowBroadcastNotification(title string, message string) error {
	scriptPath, err := broadcastScriptPath()
	if err != nil {
		return fmt.Errorf("gagal menyiapkan notifikasi: %w", err)
	}
	currentExe, _ := os.Executable()
	return spawnPowerShellFile(scriptPath,
		"-ExePath", currentExe,
		"-Title", title,
		"-Message", message,
	)
}
