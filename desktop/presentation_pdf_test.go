package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// buildTinyPDF returns a minimal valid 1-page PDF (1280x720, one line of
// text) with correct xref byte offsets.
func buildTinyPDF() []byte {
	stream := "BT /F1 96 Tf 120 330 Td (TES PDF SLIDE) Tj ET"
	objs := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1280 720] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(stream), stream),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	}
	var b strings.Builder
	b.WriteString("%PDF-1.4\n")
	offsets := make([]int, len(objs))
	for i, body := range objs {
		offsets[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, body)
	}
	xref := b.Len()
	b.WriteString("xref\n0 6\n0000000000 65535 f \n")
	for _, off := range offsets {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF", xref)
	return []byte(b.String())
}

func TestRenderPDFSlidesProducesImage(t *testing.T) {
	if _, err := findBrowserExecutable(); err != nil {
		t.Skipf("no Chrome/Edge on this machine: %v", err)
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "tiny.pdf")
	if err := os.WriteFile(src, buildTinyPDF(), 0o644); err != nil {
		t.Fatal(err)
	}
	outDir := filepath.Join(dir, "slides")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatal(err)
	}
	files, err := renderPDFSlides(src, outDir)
	if err != nil {
		t.Fatalf("renderPDFSlides: %v", err)
	}
	if len(files) != 1 {
		t.Fatalf("want 1 slide, got %d", len(files))
	}
	data, err := os.ReadFile(files[0])
	if err != nil {
		t.Fatal(err)
	}
	if len(data) < 4096 {
		t.Fatalf("rendered slide suspiciously small (%d bytes) — likely blank/black", len(data))
	}
	if !(data[0] == 0xFF && data[1] == 0xD8) {
		t.Fatalf("slide is not a JPEG (first bytes %x %x)", data[0], data[1])
	}
}
