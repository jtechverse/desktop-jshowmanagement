package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// Local-server discovery over the LAN (UDP beacons).
//
// SERVER JSHOWMANAGEMENT LOKAL broadcasts a small JSON beacon every 2s on
// UDP 47822 (and answers "DISCOVER" probes immediately). This client keeps
// a passive cache of fresh beacons AND actively queries with an ephemeral
// socket — the query path matters when the launcher and this client run on
// the SAME machine: both cannot bind :47822, so the passive listener fails
// to start there, while the ephemeral query still gets a unicast reply
// from the launcher's listener. (The previous implementation closed its
// query socket instantly and relied solely on the passive listener, which
// is why detection always failed on single-machine setups.)
//
// Beacons carry no secrets — only ports and a machine fingerprint.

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

// ingest parses one beacon packet (from the passive listener or a query
// reply) and caches it. The source address IP wins over the payload IP
// when the payload IP is loopback/empty, because the payload IP is the
// sender's own view which can be a virtual adapter on shared machines.
func (d *localDiscoveryState) ingest(payload []byte, addr net.Addr) {
	var b LocalServerBeacon
	if json.Unmarshal(payload, &b) != nil || b.WebPort <= 0 {
		return
	}
	sourceIP := ""
	if udpAddr, ok := addr.(*net.UDPAddr); ok && udpAddr.IP != nil {
		sourceIP = udpAddr.IP.String()
	}
	// The source address is the IP this machine actually reached the
	// sender on — more trustworthy than the payload's self-reported IP
	// (older launchers could report a virtual adapter address).
	if parsed := net.ParseIP(sourceIP); parsed != nil && !parsed.IsLoopback() {
		b.IP = sourceIP
	} else if b.IP == "" || b.IP == "127.0.0.1" || b.IP == "::1" {
		b.IP = sourceIP
	}
	if b.IP == "" || b.IP == "127.0.0.1" || b.IP == "::1" {
		return
	}
	b.LastSeen = time.Now().Format(time.RFC3339)
	// One entry per physical server: the same machine heard on two
	// interfaces (multi-homed host / CI runner) must not double-count.
	key := "|" + b.IP
	if b.MachineID != "" {
		key = "m:" + b.MachineID
	}
	d.mu.Lock()
	d.seen[key] = b
	d.mu.Unlock()
}

func (d *localDiscoveryState) listen() {
	conn, err := net.ListenPacket("udp", fmt.Sprintf(":%d", localDiscoveryPort))
	if err != nil {
		// Port held by the local server launcher on this same machine:
		// passive listening is impossible, but DiscoverLocalServers'
		// ephemeral query still reaches the launcher's responder.
		return
	}
	defer conn.Close()
	buf := make([]byte, 4096)
	for {
		n, addr, err := conn.ReadFrom(buf)
		if err != nil {
			return
		}
		if n == 0 || strings.TrimSpace(string(buf[:n])) == "DISCOVER" {
			continue
		}
		d.ingest(buf[:n], addr)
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

func discoveryBroadcastTargets() []*net.UDPAddr {
	targets := []*net.UDPAddr{{IP: net.IPv4(255, 255, 255, 255), Port: localDiscoveryPort}}
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return targets
	}
	seen := map[string]bool{"255.255.255.255": true}
	for _, addr := range addrs {
		ipNet, ok := addr.(*net.IPNet)
		if !ok || ipNet.IP.IsLoopback() {
			continue
		}
		ip4 := ipNet.IP.To4()
		if ip4 == nil || ipNet.Mask == nil || len(ipNet.Mask) != 4 {
			continue
		}
		bcast := net.IPv4(ip4[0]|^ipNet.Mask[0], ip4[1]|^ipNet.Mask[1], ip4[2]|^ipNet.Mask[2], ip4[3]|^ipNet.Mask[3])
		key := bcast.String()
		if !seen[key] {
			seen[key] = true
			targets = append(targets, &net.UDPAddr{IP: bcast, Port: localDiscoveryPort})
		}
	}
	return targets
}

// DiscoverLocalServers returns fresh local-server beacons heard on this LAN.
// It sends DISCOVER probes from an ephemeral socket and collects unicast
// replies for up to ~1.8s, merged with the passive beacon cache. When UDP
// yields nothing (e.g. Windows Firewall dropping inbound UDP to the
// launcher on the same machine), it falls back to a parallel HTTP probe
// scan of the local subnets against the well-known local-server identity
// endpoint — the HTTP ports are the ones already reachable for the web UI.
var discoverMu sync.Mutex

func (a *App) DiscoverLocalServers() []LocalServerBeacon {
	if !discoverMu.TryLock() {
		// A scan/query cycle is already running (auto-switch ticks must
		// not stack multi-second subnet scans).
		return discovery.fresh()
	}
	defer discoverMu.Unlock()
	startLocalDiscovery()

	if conn, err := net.ListenPacket("udp", ":0"); err == nil {
		defer conn.Close()
		query := []byte("DISCOVER")
		for _, target := range discoveryBroadcastTargets() {
			_, _ = conn.WriteTo(query, target)
		}
		_ = conn.SetReadDeadline(time.Now().Add(1800 * time.Millisecond))
		buf := make([]byte, 4096)
		for {
			n, addr, err := conn.ReadFrom(buf)
			if err != nil {
				break
			}
			if n > 0 {
				discovery.ingest(buf[:n], addr)
			}
		}
	}

	fresh := discovery.fresh()
	if len(fresh) == 0 {
		discovery.scanHTTP()
		fresh = discovery.fresh()
	}
	return fresh
}

func probeLocalServerHTTP(client *http.Client, baseURL string) bool {
	resp, err := client.Get(strings.TrimRight(baseURL, "/") + "/api/local-server/discovery")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return strings.Contains(string(body), "jshowmanagement-local")
}

// scanHTTP probes candidate LAN addresses (own IPs first, then their /24
// peers) on the default local web/backend ports in parallel.
func (d *localDiscoveryState) scanHTTP() {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return
	}
	own := []string{}
	subnets := map[string]bool{}
	type candidate struct{ ip string }
	candidates := []candidate{}
	seenIP := map[string]bool{}
	addIP := func(ip string) {
		ip4 := net.ParseIP(ip).To4()
		if ip4 == nil || ip4.IsLoopback() {
			return
		}
		if !seenIP[ip] {
			seenIP[ip] = true
			candidates = append(candidates, candidate{ip})
		}
		_ = ip4
	}
	for _, a := range addrs {
		ipNet, ok := a.(*net.IPNet)
		if !ok || ipNet.IP.IsLoopback() {
			continue
		}
		ip4 := ipNet.IP.To4()
		if ip4 == nil || !ip4.IsPrivate() {
			continue
		}
		own = append(own, ip4.String())
		prefix := fmt.Sprintf("%d.%d.%d.", ip4[0], ip4[1], ip4[2])
		if !subnets[prefix] {
			subnets[prefix] = true
		}
	}
	for _, ip := range own {
		addIP(ip)
	}
	for prefix := range subnets {
		for i := 1; i < 255; i++ {
			addIP(fmt.Sprintf("%s%d", prefix, i))
		}
	}
	if len(candidates) == 0 {
		return
	}

	ports := []int{4310, 4311}
	client := &http.Client{Timeout: 300 * time.Millisecond}
	type hit struct {
		ip   string
		port int
	}
	results := make(chan hit, len(candidates))
	stop := make(chan struct{})
	var wg sync.WaitGroup
	sem := make(chan struct{}, 24)
	for _, c := range candidates {
		wg.Add(1)
		go func(ip string) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-stop:
				return
			}
			defer func() { <-sem }()
			for _, p := range ports {
				select {
				case <-stop:
					return
				default:
				}
				if probeLocalServerHTTP(client, fmt.Sprintf("http://%s:%d", ip, p)) {
					results <- hit{ip: ip, port: p}
					return
				}
			}
		}(c.ip)
	}
	go func() {
		wg.Wait()
		close(results)
	}()

	now := time.Now().Format(time.RFC3339)
	deadline := time.Now().Add(6 * time.Second)
	for {
		select {
		case h, ok := <-results:
			if !ok {
				return
			}
			close(stop)
			d.mu.Lock()
			d.seen["|"+h.ip] = LocalServerBeacon{
				IP: h.ip, WebPort: h.port, AdminPort: 4312, BackendPort: 4311, LastSeen: now,
			}
			d.mu.Unlock()
			return
		case <-time.After(time.Until(deadline)):
			close(stop)
			return
		}
	}
}
