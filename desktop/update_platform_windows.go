//go:build windows

package main

import (
	"context"
	"os"
	"os/exec"
	"syscall"

	"github.com/getlantern/systray"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// exitProcessForUpdate mengakhiri proses aplikasi sepenuhnya agar helper
// pemasang bisa menimpa exe. runtime.Quit saja tidak cukup: goroutine
// systray (startTray) tetap hidup dan menahan proses, sehingga exe lama
// tidak pernah terganti dan notifikasi update muncul lagi selamanya.
func exitProcessForUpdate(ctx context.Context) {
	if ctx != nil {
		runtime.Quit(ctx)
	}
	systray.Quit()
	os.Exit(0)
}

// spawnInstallerHelper menjalankan script PowerShell pemasang update secara
// detached dan tersembunyi, agar tetap hidup setelah aplikasi ini keluar.
func spawnInstallerHelper(scriptPath string) error {
	return spawnPowerShellFile(scriptPath)
}

// spawnPowerShellFile menjalankan script PowerShell secara detached dan
// tersembunyi dengan argumen tambahan (dipakai juga notifikasi broadcast).
func spawnPowerShellFile(scriptPath string, extraArgs ...string) error {
	args := []string{
		"-NoProfile",
		"-NonInteractive",
		"-WindowStyle", "Hidden",
		"-ExecutionPolicy", "Bypass",
		"-File", scriptPath,
	}
	args = append(args, extraArgs...)
	cmd := exec.Command("powershell", args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Start()
}
