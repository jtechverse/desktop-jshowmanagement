//go:build windows

package main

import (
	"fmt"
	"path/filepath"

	"github.com/go-ole/go-ole"
	"github.com/go-ole/go-ole/oleutil"
)

func mustCall(disp *ole.IDispatch, name string, args ...interface{}) *ole.VARIANT {
	v, err := oleutil.CallMethod(disp, name, args...)
	if err != nil {
		panic(fmt.Errorf("%s: %w", name, err))
	}
	return v
}

func mustGet(disp *ole.IDispatch, name string) *ole.VARIANT {
	v, err := oleutil.GetProperty(disp, name)
	if err != nil {
		panic(err)
	}
	return v
}

/**
 * Exports every slide of a PowerPoint deck to PNG by driving the installed
 * Microsoft PowerPoint through COM automation (Slide.Export). This preserves
 * the operator's exact rendering — fonts, images, layout. All COM work
 * happens in this one goroutine; failures panic-recover into errors so a
 * missing Office install degrades to a clear message.
 */
func exportPowerPointSlides(srcPath, outDir string) (files []string, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("Microsoft PowerPoint tidak tersedia/gagal dibuka (%v) — instal Microsoft PowerPoint, atau ekspor slide ke PDF dan pakai jalur PDF", r)
		}
	}()

	_ = ole.CoInitializeEx(0, ole.COINIT_MULTITHREADED)
	defer ole.CoUninitialize()

	unk, err := oleutil.CreateObject("PowerPoint.Application")
	if err != nil {
		return nil, fmt.Errorf("Microsoft PowerPoint tidak terdeteksi di komputer ini (%v) — instal PowerPoint, atau gunakan file PDF", err)
	}
	defer unk.Release()
	appUnk, err := unk.QueryInterface(ole.IID_IDispatch)
	if err != nil {
		return nil, fmt.Errorf("tidak bisa mengontrol PowerPoint: %w", err)
	}
	app := appUnk
	defer app.Release()

	// Presentations and Slides are properties (not methods) in the
	// PowerPoint object model — calling them as methods fails with
	// DISP_E_MEMBERNOTFOUND.
	presentations := mustGet(app, "Presentations").ToIDispatch()
	defer presentations.Release()

	// Open(FileName, ReadOnly, Untitled, WithWindow)
	pres := mustCall(presentations, "Open", srcPath, true, false, false).ToIDispatch()
	defer pres.Release()

	slides := mustGet(pres, "Slides").ToIDispatch()
	defer slides.Release()
	count := int(mustGet(slides, "Count").Val)
	if count < 1 {
		return nil, fmt.Errorf("presentasi kosong (tidak ada slide)")
	}

	for i := 1; i <= count; i++ {
		slide := mustCall(slides, "Item", i).ToIDispatch()
		out := filepath.Join(outDir, fmt.Sprintf("slide-%03d.png", i-1))
		mustCall(slide, "Export", out, "PNG", 1920, 1080)
		slide.Release()
		files = append(files, out)
	}

	mustCall(pres, "Close")
	mustCall(app, "Quit")
	return files, nil
}
