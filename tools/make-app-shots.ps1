# Photographs the game itself (light and dark) on puzzles in progress, as test pictures for the
# screenshot reader: writes tools/fixtures/app-<puzzle>-<light|dark>.png.
# Needs the local test server running (tools/serve.ps1, port 8765) and Microsoft Edge.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'tools\fixtures'
New-Item -ItemType Directory -Force $out | Out-Null
$edge = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge was not found.' }
foreach ($shot in @(@{ id = 'castle-2'; seed = 5 }, @{ id = 'cactus-3'; seed = 9 })) {
  foreach ($theme in 'light', 'dark') {
    $png = Join-Path $out ("app-{0}-{1}.png" -f $shot.id, $theme)
    $profile = Join-Path $env:TEMP ("nono-shot-" + [guid]::NewGuid())
    $args = @('--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--window-size=1000,780', '--virtual-time-budget=4000', "--user-data-dir=$profile", "--screenshot=$png")
    if ($theme -eq 'dark') { $args += '--force-dark-mode'; $args += '--blink-settings=preferredColorScheme=0' }
    $args += ("http://localhost:8765/tools/app-shot.html?id={0}&seed={1}" -f $shot.id, $shot.seed)
    & $edge @args | Out-Null
    Start-Sleep -Milliseconds 300
    Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue
    Write-Output "Wrote $png"
  }
}
