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
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/chromedp/chromedp"
	"github.com/pdfcpu/pdfcpu/pkg/api"
)

// Bundled PDF.js (Mozilla) used to rasterize pages on a <canvas> inside
// the system Chromium. Canvas screenshots are reliable headlessly —
// unlike the built-in PDF viewer plug-in surface, whose screenshots
// come back black/grey in headless Chrome. Some environments (clean
// Edge profiles) never finish the pdf.js module/worker boot, so the
// harness is tried first with a bounded wait and the native viewer
// screenshot path remains as a fallback.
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

func pdfPageGeometry(ctx context.Context, srcPath string) (count, width, height int, err error) {
	count, err = api.PageCountFile(ctx, srcPath)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("gagal membaca PDF: %w", err)
	}
	if count < 1 {
		return 0, 0, 0, fmt.Errorf("PDF tidak memiliki halaman")
	}
	width, height = 1280, 720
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
	return count, width, height, nil
}

func headlessOpts(browser string, width, height int) []chromedp.ExecAllocatorOption {
	return append(chromedp.DefaultExecAllocatorOptions[:],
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
}

/**
 * Primary renderer: embedded pdf.js harness drawing each page on a
 * canvas (local loopback server), screenshotted per page. Bounded
 * readiness wait per page — environments where the module/worker boot
 * never completes (observed in clean Edge profiles) fail over to the
 * native viewer path instead of hanging.
 */
func renderPDFSlidesHarness(ctx context.Context, srcPath, outDir, browser string, count, width, height int) ([]string, error) {
	abs, err := filepath.Abs(srcPath)
	if err != nil {
		return nil, err
	}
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

	allocCtx, cancelAlloc := chromedp.NewExecAllocator(ctx, headlessOpts(browser, width, height)...)
	defer cancelAlloc()
	browserCtx, cancelBrowser := chromedp.NewContext(allocCtx)
	defer cancelBrowser()

	files := make([]string, 0, count)
	for page := 1; page <= count; page++ {
		pageURL := fmt.Sprintf("%s/?page=%d&w=%d", base, page, width)
		if _, err := chromedp.Run(browserCtx, chromedp.Navigate(pageURL)); err != nil {
			return nil, fmt.Errorf("gagal merender halaman %d: %w", page, err)
		}
		// Manual readiness loop (immune to rAF throttling), bounded so a
		// stuck module/worker boot fails over instead of hanging.
		deadline := time.Now().Add(60 * time.Second)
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

/**
 * Fallback renderer: the system Chromium built-in PDF viewer,
 * screenshotted per page. Works everywhere the viewer plugin surface
 * is captured (it is what environments where the pdf.js harness
 * cannot boot fall back to), though headless screenshots of the
 * viewer can be blank on some Chrome versions — hence harness-first.
 */
func renderPDFSlidesNative(ctx context.Context, srcPath, outDir, browser string, count, width, height int) ([]string, error) {
	abs, err := filepath.Abs(srcPath)
	if err != nil {
		return nil, err
	}
	baseURL := (&url.URL{Scheme: "file", Path: filepath.ToSlash(abs)}).String()

	allocCtx, cancelAlloc := chromedp.NewExecAllocator(ctx, headlessOpts(browser, width, height)...)
	defer cancelAlloc()
	browserCtx, cancelBrowser := chromedp.NewContext(allocCtx)
	defer cancelBrowser()

	files := make([]string, 0, count)
	for page := 1; page <= count; page++ {
		pageURL := fmt.Sprintf("%s#page=%d&toolbar=0&view=fit", baseURL, page)
		if _, err := chromedp.Run(browserCtx, chromedp.Navigate(pageURL)); err != nil {
			return nil, fmt.Errorf("gagal merender halaman %d: %w", page, err)
		}
		// The viewer paints asynchronously; give it a generous settle
		// window before capturing (too short = grey/black frames).
		if _, err := chromedp.Run(browserCtx, chromedp.Sleep(2500*time.Millisecond)); err != nil {
			return nil, fmt.Errorf("gagal merender halaman %d: %w", page, err)
		}
		buf, err := chromedp.Run(browserCtx, chromedp.FullScreenshot(90))
		if err != nil {
			return nil, fmt.Errorf("gagal merender halaman %d: %w", page, err)
		}
		out := filepath.Join(outDir, fmt.Sprintf("slide-%03d.jpg", page-1))
		if err := os.WriteFile(out, buf, 0o644); err != nil {
			return nil, err
		}
		files = append(files, out)
	}
	return files, nil
}

/**
 * Renders each PDF page to a JPEG: pdf.js canvas harness first
 * (deterministic, correct frames), native Chromium PDF viewer as
 * fallback. Page count/dimensions come from pdfcpu (pure Go).
 */
func renderPDFSlides(srcPath, outDir string) ([]string, error) {
	browser, err := findBrowserExecutable()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	count, width, height, err := pdfPageGeometry(ctx, srcPath)
	if err != nil {
		return nil, err
	}

	files, herr := renderPDFSlidesHarness(ctx, srcPath, outDir, browser, count, width, height)
	if herr == nil {
		return files, nil
	}
	// Clean partial harness output before the fallback re-renders.
	for _, f := range files {
		_ = os.Remove(f)
	}
	if matches, _ := filepath.Glob(filepath.Join(outDir, "slide-*.jpg")); matches != nil {
		for _, f := range matches {
			_ = os.Remove(f)
		}
	}
	nativeFiles, nerr := renderPDFSlidesNative(ctx, srcPath, outDir, browser, count, width, height)
	if nerr != nil {
		return nil, fmt.Errorf("render PDF gagal (pdf.js: %v; viewer bawaan: %w)", herr, nerr)
	}
	return nativeFiles, nil
}
