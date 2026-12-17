package main

import (
	"embed"
	"io/fs"
	"log"
	"os"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var embeddedAssets embed.FS

func main() {
	if !claimSingleInstance() {
		os.Exit(0)
	}
	app := NewApp()
	startTray(app)

	assets, err := fs.Sub(embeddedAssets, "frontend/dist")
	if err != nil {
		log.Fatal(err)
	}

	err = wails.Run(&options.App{
		Title:     "JSHOWMANAGEMENT",
		Width:     1440,
		Height:    900,
		MinWidth:  1024,
		MinHeight: 640,
		AssetServer: &assetserver.Options{
			Assets:     assets,
			Middleware: assetMiddleware(assets),
		},
		BackgroundColour: options.NewRGB(15, 15, 16),
		HideWindowOnClose: true,
		OnStartup:         app.startup,
		Bind: []interface{}{
			app,
		},
		Windows: &windows.Options{
			Theme:               windows.Dark,
			WebviewIsTransparent: false,
			WindowIsTranslucent: false,
			DisableWindowIcon:   false,
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}
