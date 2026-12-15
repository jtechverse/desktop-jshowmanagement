//go:build windows

package main

import (
	"os/exec"
	"syscall"
)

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
