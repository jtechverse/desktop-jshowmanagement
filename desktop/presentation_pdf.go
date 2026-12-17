package main

import (
	"context"
	"embed"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/chromedp/chromedp"
	"github.com/pdfcpu/pdfcpu/pkg/api"
)

// Bundled PDF.js (Mozilla) used to rasterize pages on a <canvas> inside
// the system Chromium. Canvas screenshots are reliable headlessly —
// unlike the built-in PDF viewer plug-in surface, whose screenshots
// come back black/grey in headless Chrome (the previous approach).
//
//go:embed pdfjs-assets/pdf.min.mjs pdfjs-assets/pdf.worker.min.mjs
var pdfjsAssets embed.FS

func findBrowserExecutable() (string, error) {
	var candidates []string
	if pf := os.Getenv("ProgramFiles"); pf != "" {
		candidates = append(candidates,
			filepath.Join(pf, "Google", "Chrome", "Application", "chrome.exe"),
			filepath.Join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
		)
	}
	if pf := os.Getenv("ProgramFiles(x86)"); pf != "" {
		candidates = append(candidates,
			filepath.Join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
			filepath.Join(pf, "Google", "Chrome", "Application", "chrome.exe"),
		)
	}
	if la := os.Getenv("LOCALAPPDATA"); la != "" {
		candidates = append(candidates,
			filepath.Join(la, "Google", "Chrome", "Application", "chrome.exe"),
			filepath.Join(la, "Microsoft", "Edge", "Application", "msedge.exe"),
		)
	}
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			return c, nil
		}
	}
	return "", fmt.Errorf("browser (Chrome/Edge) tidak ditemukan untuk merender PDF — instal Chrome atau Edge terlebih dahulu")
}

const pdfHarnessHTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#ffffff}canvas{display:block}</style></head>
<body><canvas id="c"></canvas>
<script type="module">
import * as pdfjsLib from '/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
try {
  const q = new URLSearchParams(location.search);
  const pageNum = Number(q.get('page') || 1);
  const targetW = Number(q.get('w') || 1280);
  const data = await (await fetch('/doc.pdf')).arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const page = await pdf.getPage(pageNum);
  const base = page.getViewport({ scale: 1 });
  const scale = targetW / base.width;
  const viewport = page.getViewport({ scale });
  const canvas = document.getElementById('c');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  window.__ready = true;
} catch (e) {
  window.__pdfError = String(e && e.message ? e.message : e);
  window.__ready = true;
}
</script>
</body></html>`

/**
 * Renders each PDF page to an image by driving the system Chromium with
 * an embedded pdf.js harness: the page is drawn on a <canvas> at 1280px
 * wide and the viewport is screenshotted — exactly what an operator
 * would see, with vector text/images preserved. Page count/dimensions
 * come from pdfcpu (pure Go).
 */
func renderPDFSlides(srcPath, outDir string) ([]string, error) {
	browser, err := findBrowserExecutable()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	count, err := api.PageCountFile(ctx, srcPath)
	if err != nil {
		return nil, fmt.Errorf("gagal membaca PDF: %w", err)
	}
	if count < 1 {
		return nil, fmt.Errorf("PDF tidak memiliki halaman")
	}

	width, height := 1280, 720
	if dims, derr := api.PageDimsFile(ctx, srcPath); derr == nil && len(dims) > 0 {
		height = 0
		for _, d := range dims {
			if d.Width <= 0 || d.Height <= 0 {
				continue
			}
			h := int(math.Round(d.Height * (1280 / d.Width)))
			if h > height {
				height = h
			}
		}
		if height < 240 {
			height = 240
		}
		if height > 1600 {
			height = 1600
		}
	}

	abs, err := filepath.Abs(srcPath)
	if err != nil {
		return nil, err
	}

	// Local loopback server for the harness: pdf.js assets from the
	// embedded FS, the harness page inline, and the PDF itself.
	assetsSub, err := fs.Sub(pdfjsAssets, "pdfjs-assets")
	if err != nil {
		return nil, fmt.Errorf("aset pdf.js tidak tersedia: %w", err)
	}
	mux := http.NewServeMux()
	mux.Handle("/pdf.min.mjs", http.FileServerFS(assetsSub))
	mux.Handle("/pdf.worker.min.mjs", http.FileServerFS(assetsSub))
	mux.HandleFunc("/doc.pdf", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, abs)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, pdfHarnessHTML)
	})
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("gagal membuka server render PDF lokal: %w", err)
	}
	server := &http.Server{Handler: mux}
	go func() { _ = server.Serve(ln) }()
	defer server.Close()
	base := "http://" + ln.Addr().String()

	opts := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.ExecPath(browser),
		chromedp.Flag("window-size", fmt.Sprintf("%d,%d", width, height)),
		chromedp.Flag("force-device-scale-factor", "1"),
		chromedp.Flag("hide-scrollbars", true),
		// Clean-profile Edge/Chrome can stall on first-run/network
		// heuristics; these flags keep headless starts deterministic.
		chromedp.Flag("no-first-run", true),
		chromedp.Flag("no-default-browser-check", true),
		chromedp.Flag("disable-dev-shm-usage", true),
		chromedp.Flag("disable-gpu", true),
		chromedp.Flag("mute-audio", true),
	)
	allocCtx, cancelAlloc := chromedp.NewExecAllocator(ctx, opts...)
	defer cancelAlloc()
	browserCtx, cancelBrowser := chromedp.NewContext(allocCtx)
	defer cancelBrowser()

	files := make([]string, 0, count)
	for page := 1; page <= count; page++ {
		pageURL := fmt.Sprintf("%s/?page=%d&w=%d", base, page, width)
		if _, err := chromedp.Run(browserCtx, chromedp.Navigate(pageURL)); err != nil {
			return nil, fmt.Errorf("gagal merender halaman %d: %w", page, err)
		}
		// Manual readiness loop: immune to rAF throttling in headless
		// Edge/Chrome, and surfaces the harness's own JS error fast
		// instead of an opaque poll timeout.
		deadline := time.Now().Add(180 * time.Second)
		for {
			pdfErr, _ := chromedp.Run(browserCtx, chromedp.Evaluate[string]("window.__pdfError || ''"))
			if pdfErr != "" {
				return nil, fmt.Errorf("gagal merender halaman %d: %s", page, pdfErr)
			}
			ready, _ := chromedp.Run(browserCtx, chromedp.Evaluate[bool]("window.__ready === true"))
			if ready {
				break
			}
			if time.Now().After(deadline) {
				return nil, fmt.Errorf("gagal merender halaman %d: timeout menunggu render PDF", page)
			}
			time.Sleep(300 * time.Millisecond)
		}
		buf, err := chromedp.Run(browserCtx, chromedp.FullScreenshot(90))
		if err != nil {
			return nil, fmt.Errorf("gagal merender halaman %d: %w", page, err)
		}
		if len(buf) < 1024 {
			return nil, fmt.Errorf("render halaman %d terlalu kecil — PDF mungkin bermasalah", page)
		}
		out := filepath.Join(outDir, fmt.Sprintf("slide-%03d.jpg", page-1))
		if err := os.WriteFile(out, buf, 0o644); err != nil {
			return nil, err
		}
		files = append(files, out)
	}
	return files, nil
}
