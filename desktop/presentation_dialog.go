package main

import (
	"context"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

func pickPresentationFile(ctx context.Context) (string, error) {
	return runtime.OpenFileDialog(ctx, runtime.OpenDialogOptions{
		Title: "Pilih file presentasi",
		Filters: []runtime.FileFilter{
			{DisplayName: "Presentasi (*.ppt;*.pptx;*.pdf)", Pattern: "*.ppt;*.pptx;*.pdf"},
			{DisplayName: "Semua file (*.*)", Pattern: "*.*"},
		},
	})
}

func toggleFullscreen(ctx context.Context, fullscreen bool) {
	if ctx == nil {
		return
	}
	if fullscreen {
		runtime.WindowFullscreen(ctx)
	} else {
		runtime.WindowUnfullscreen(ctx)
	}
}
