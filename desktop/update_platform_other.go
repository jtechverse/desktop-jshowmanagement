//go:build !windows

package main

import (
	"context"
	"fmt"
	"os"
)

func exitProcessForUpdate(_ context.Context) {
	os.Exit(0)
}

// Auto-update saat ini hanya didukung di Windows (platform desktop resmi).
func spawnInstallerHelper(string) error {
	return fmt.Errorf("auto-update hanya didukung di Windows")
}

func spawnPowerShellFile(string, ...string) error {
	return fmt.Errorf("helper PowerShell hanya didukung di Windows")
}
