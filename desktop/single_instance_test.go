//go:build windows

package main

import (
	"testing"

	"golang.org/x/sys/windows"
)

func TestClaimSingleInstanceSecondClaimLoses(t *testing.T) {
	if !claimSingleInstance() {
		t.Fatal("first claim must win")
	}
	// The second CreateMutex for the same name in this process observes
	// ERROR_ALREADY_EXISTS (and signals the first via the loopback port,
	// which is not listening in tests — the signal is best-effort).
	if claimSingleInstance() {
		t.Fatal("second claim must lose while the mutex is held")
	}
	if singleInstanceHandle != 0 {
		_ = windows.CloseHandle(singleInstanceHandle)
		singleInstanceHandle = 0
	}
}
