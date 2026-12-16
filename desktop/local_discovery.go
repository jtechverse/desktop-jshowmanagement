package main

import (
	"encoding/json"
	"fmt"
	"net"
	"sort"
	"strings"
	"sync"
	"time"
)

// Local-server discovery over the LAN (UDP beacons).
//
// SERVER JSHOWMANAGEMENT LOKAL broadcasts a small JSON beacon every 2s on
// UDP 47822 (and answers "DISCOVER" queries immediately). This listener
// caches fresh beacons so the settings UI can offer "detect automatically"
// and the client can follow the server when its LAN IP changes. Beacons
// carry no secrets — only ports and a machine fingerprint.

const localDiscoveryPort = 47822
const localBeaconMaxAge = 10 * time.Second

type LocalServerBeacon struct {
	IP          string `json:"ip"`
	WebPort     int    `json:"webPort"`
	AdminPort   int    `json:"adminPort"`
	BackendPort int    `json:"backendPort"`
	MachineID   string `json:"machineId"`
	Version     string `json:"version"`
	LastSeen    string `json:"lastSeen"`
}

type localDiscoveryState struct {
	mu   sync.Mutex
	seen map[string]LocalServerBeacon
}

var discoveryOnce sync.Once
var discovery = &localDiscoveryState{seen: map[string]LocalServerBeacon{}}

func startLocalDiscovery() {
	discoveryOnce.Do(func() {
		go discovery.listen()
	})
}

func (d *localDiscoveryState) listen() {
	conn, err := net.ListenPacket("udp", fmt.Sprintf(":%d", localDiscoveryPort))
	if err != nil {
		return
	}
	defer conn.Close()
	buf := make([]byte, 4096)
	for {
		n, addr, err := conn.ReadFrom(buf)
		if err != nil {
			return
		}
		if n == 0 {
			continue
		}
		payload := strings.TrimSpace(string(buf[:n]))
		if payload == "DISCOVER" {
			continue
		}
		var b LocalServerBeacon
		if json.Unmarshal([]byte(payload), &b) != nil || b.WebPort <= 0 {
			continue
		}
		if b.IP == "" {
			if udpAddr, ok := addr.(*net.UDPAddr); ok {
				b.IP = udpAddr.IP.String()
			}
		}
		if b.IP == "" || b.IP == "127.0.0.1" || b.IP == "::1" {
			continue
		}
		b.LastSeen = time.Now().Format(time.RFC3339)
		key := b.MachineID + "|" + b.IP
		if b.MachineID == "" {
			key = b.IP
		}
		d.mu.Lock()
		d.seen[key] = b
		d.mu.Unlock()
	}
}

func (d *localDiscoveryState) fresh() []LocalServerBeacon {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := make([]LocalServerBeacon, 0, len(d.seen))
	cutoff := time.Now().Add(-localBeaconMaxAge)
	for key, b := range d.seen {
		seenAt, err := time.Parse(time.RFC3339, b.LastSeen)
		if err != nil || seenAt.Before(cutoff) {
			delete(d.seen, key)
			continue
		}
		out = append(out, b)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].LastSeen > out[j].LastSeen })
	return out
}

// DiscoverLocalServers returns fresh local-server beacons heard on this LAN.
// It also sends a broadcast "DISCOVER" probe and waits briefly for replies
// so a just-started server is found without waiting for its next tick.
func (a *App) DiscoverLocalServers() []LocalServerBeacon {
	startLocalDiscovery()
	go func() {
		conn, err := net.Dial("udp", fmt.Sprintf("255.255.255.255:%d", localDiscoveryPort))
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = conn.Write([]byte("DISCOVER"))
	}()
	deadline := time.Now().Add(1500 * time.Millisecond)
	for {
		current := discovery.fresh()
		if len(current) > 0 || time.Now().After(deadline) {
			return current
		}
		time.Sleep(150 * time.Millisecond)
	}
}
