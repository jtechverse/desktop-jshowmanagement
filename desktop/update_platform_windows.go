//go:build windows

package main

import (
	"os/exec"
	"syscall"
)

// spawnInstallerHelper menjalankan script PowerShell pemasang update secara
// detached dan tersembunyi, agar tetap hidup setelah aplikasi ini keluar.
func spawnInstallerHelper(scriptPath string) error {
	cmd := exec.Command(
		"powershell",
		"-NoProfile",
		"-NonInteractive",
		"-WindowStyle", "Hidden",
		"-ExecutionPolicy", "Bypass",
		"-File", scriptPath,
	)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Start()
}
