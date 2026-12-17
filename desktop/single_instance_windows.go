//go:build windows

package main

import (
	"fmt"
	"net"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows"
)

const (
	singleInstanceMutexName = `Local\JSHOWMANAGEMENT-Desktop-Singleton`
	singleInstancePort      = 47823
)

var singleInstanceHandle windows.Handle

// claimSingleInstance reports whether this process may run the app. When a
// previous instance already owns the mutex, it signals that instance to
// show its window and returns false (this process must exit before
// starting Wails). Without this, every launch spawns another full process
// with its own tray icon, and users end up with duplicate tray icons whose
// windows they cannot reopen (force-kill via Task Manager).
func claimSingleInstance() bool {
	namePtr, err := windows.UTF16PtrFromString(singleInstanceMutexName)
	if err != nil {
		return true
	}
	h, err := windows.CreateMutex(nil, false, namePtr)
	// x/sys surfaces ERROR_ALREADY_EXISTS as the returned error (with a
	// valid handle) — check it before the generic failure branch.
	if err == windows.ERROR_ALREADY_EXISTS {
		singleInstanceHandle = h
		signalExistingInstance()
		return false
	}
	if err != nil {
		// Mutex unavailable (permissions): run anyway rather than
		// refusing to start.
		return true
	}
	singleInstanceHandle = h
	return true
}

func signalExistingInstance() {
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", singleInstancePort), 2*time.Second)
	if err != nil {
		return
	}
	defer conn.Close()
	_, _ = conn.Write([]byte("SHOW\n"))
}

func listenSingleInstancePort(show func()) {
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", singleInstancePort))
	if err != nil {
		return
	}
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				buf := make([]byte, 16)
				if _, err := conn.Read(buf); err == nil {
					show()
				}
			}()
		}
	}()
}

// showAppWindow brings the hidden/minimized app window back to the front.
// Show alone leaves a minimized window minimized, which reads as "the
// tray icon does nothing" — always unminimise as well.
func showAppWindow(a *App) {
	if a == nil || a.ctx == nil {
		return
	}
	runtime.Show(a.ctx)
	runtime.WindowUnminimise(a.ctx)
}
