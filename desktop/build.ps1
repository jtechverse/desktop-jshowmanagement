$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# The embedded UI must talk to the real backend, not the asset server.
# For production desktop builds, set these before running, e.g.:
#   $env:VITE_API_URL='https://api.jshowmanagement.example/api'
#   $env:VITE_SOCKET_URL='https://api.jshowmanagement.example'
if (-not $env:VITE_API_URL) { $env:VITE_API_URL = 'http://localhost:4100/api' }
if (-not $env:VITE_SOCKET_URL) { $env:VITE_SOCKET_URL = 'http://localhost:4100' }
Write-Host "API: $env:VITE_API_URL | Socket: $env:VITE_SOCKET_URL"

Write-Host 'Building web frontend...'
npm --prefix ../frontend run build
if ($LASTEXITCODE -ne 0) { throw "frontend build failed" }

node ./copy-dist.mjs
if ($LASTEXITCODE -ne 0) { throw "copy-dist failed" }

Write-Host 'Building desktop app (Go + Wails)...'
# Icon assets are canonical tracked files at the desktop root (build/ is
# gitignored, so CI checkouts have neither appicon.png nor icon.ico and
# Wails would fall back to a default/no icon). Always stage OUR icon into
# the Wails build locations before building.
New-Item -ItemType Directory -Force ./build/windows | Out-Null
Copy-Item ./icon.ico ./build/windows/icon.ico -Force
Copy-Item ./appicon.png ./build/appicon.png -Force
Remove-Item ./build/windows/icon.ico -ErrorAction SilentlyContinue
# NOTE: plain `go build` is refused by Wails at runtime (build-tags guard).
# Always build through the Wails CLI, which embeds the WebView2 loader.
# Set $env:DESKTOP_VERSION (e.g. '0.2.0') to bake the auto-update version in.
$wailsArgs = @('build')
if ($env:DESKTOP_VERSION) {
  $wailsArgs += '-ldflags', "-X main.Version=$($env:DESKTOP_VERSION)"
  Write-Host "Desktop version: $($env:DESKTOP_VERSION)"
}
if (Get-Command wails -ErrorAction SilentlyContinue) {
  wails @wailsArgs
  if ($LASTEXITCODE -ne 0) { throw "wails build failed" }
  Copy-Item ./build/bin/jshowmanagement-desktop.exe ./jshowmanagement-desktop.exe -Force
} else {
  & "$env:USERPROFILE\go\bin\wails.exe" @wailsArgs
  if ($LASTEXITCODE -ne 0) { throw "wails build failed (install: go install github.com/wailsapp/wails/v2/cmd/wails@latest)" }
  Copy-Item ./build/bin/jshowmanagement-desktop.exe ./jshowmanagement-desktop.exe -Force
}

Write-Host 'Done: build/bin/jshowmanagement-desktop.exe'
