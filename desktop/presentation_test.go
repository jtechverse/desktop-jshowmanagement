package main

import (
	"fmt"
	"image"
	_ "image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// minimalPDF builds a valid one-page PDF with a single text string.
func minimalPDF(text string) []byte {
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		"",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	}
	stream := fmt.Sprintf("BT /F1 48 Tf 80 400 Td (%s) Tj ET", text)
	objects[3] = fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(stream), stream)

	var b strings.Builder
	b.WriteString("%PDF-1.4\n")
	offsets := make([]int, len(objects))
	for i, body := range objects {
		offsets[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, body)
	}
	xrefPos := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n", len(objects)+1)
	b.WriteString("0000000000 65535 f \n")
	for _, off := range offsets {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objects)+1, xrefPos)
	return []byte(b.String())
}

func TestRenderPDFViaBrowser(t *testing.T) {
	if _, err := findBrowserExecutable(); err != nil {
		t.Skipf("browser tidak tersedia: %v", err)
	}
	dir := t.TempDir()
	pdfPath := filepath.Join(dir, "deck.pdf")
	if err := os.WriteFile(pdfPath, minimalPDF("Halo JSHOW"), 0o644); err != nil {
		t.Fatal(err)
	}
	outDir := filepath.Join(dir, "slides")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatal(err)
	}
	files, err := renderPDFSlides(pdfPath, outDir)
	if err != nil {
		t.Fatalf("renderPDFSlides: %v", err)
	}
	if len(files) != 1 {
		t.Fatalf("files=%d want 1", len(files))
	}
	f, err := os.Open(files[0])
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, format, err := image.Decode(f)
	if err != nil {
		t.Fatalf("decode rendered slide: %v", err)
	}
	if format != "jpeg" && format != "png" {
		t.Fatalf("format=%s", format)
	}
	if img.Bounds().Dx() < 100 || img.Bounds().Dy() < 100 {
		t.Fatalf("render too small: %v", img.Bounds())
	}
}

func TestExportPowerPointViaEnv(t *testing.T) {
	src := os.Getenv("JSHOW_TEST_PPTX")
	if src == "" {
		t.Skip("set JSHOW_TEST_PPTX to a .pptx path to run the COM export test")
	}
	outDir := filepath.Join(t.TempDir(), "slides")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatal(err)
	}
	files, err := exportPowerPointSlides(src, outDir)
	if err != nil {
		t.Fatalf("exportPowerPointSlides: %v", err)
	}
	if len(files) < 1 {
		t.Fatalf("no slides exported")
	}
	for _, f := range files {
		if _, err := os.Stat(f); err != nil {
			t.Fatalf("missing exported slide %s: %v", f, err)
		}
	}
}
