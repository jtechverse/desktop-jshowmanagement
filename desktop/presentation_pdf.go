package main

import (
	"context"
	"fmt"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/chromedp/chromedp"
	"github.com/pdfcpu/pdfcpu/pkg/api"
)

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

/**
 * Renders each PDF page to a JPEG by driving the system Chromium PDF viewer
 * headlessly (one navigation per page, fit-to-window). The screenshot is
 * therefore exactly the page an operator would see — vector text, images
 * and layout preserved. Page count/dimensions come from pdfcpu (pure Go).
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
	if dims, derr := api.PageDimsFile(ctx, srcPath); derr == nil && len(dims) > 0 && dims[0].Width > 0 && dims[0].Height > 0 {
		width = 1280
		height = int(math.Round(dims[0].Height * (1280 / dims[0].Width)))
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
	baseURL := (&url.URL{Scheme: "file", Path: filepath.ToSlash(abs)}).String()

	opts := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.ExecPath(browser),
		chromedp.Flag("window-size", fmt.Sprintf("%d,%d", width, height)),
		chromedp.Flag("force-device-scale-factor", "1"),
		chromedp.Flag("hide-scrollbars", true),
	)
	allocCtx, cancelAlloc := chromedp.NewExecAllocator(ctx, opts...)
	defer cancelAlloc()
	browserCtx, cancelBrowser := chromedp.NewContext(allocCtx)
	defer cancelBrowser()

	files := make([]string, 0, count)
	for page := 1; page <= count; page++ {
		pageURL := fmt.Sprintf("%s#page=%d&toolbar=0&view=fit", baseURL, page)
		if _, err := chromedp.RunResponse(browserCtx,
			chromedp.Navigate(pageURL),
			chromedp.Sleep(800*time.Millisecond),
		); err != nil {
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
