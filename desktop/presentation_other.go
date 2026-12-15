//go:build !windows

package main

import "fmt"

func exportPowerPointSlides(srcPath, outDir string) ([]string, error) {
	return nil, fmt.Errorf("render PowerPoint hanya tersedia di Windows — di sistem ini gunakan file PDF")
}
