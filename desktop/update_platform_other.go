//go:build !windows

package main

import "fmt"

// Auto-update saat ini hanya didukung di Windows (platform desktop resmi).
func spawnInstallerHelper(string) error {
	return fmt.Errorf("auto-update hanya didukung di Windows")
}
