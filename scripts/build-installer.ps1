param(
  [switch]$RebuildApp,
  [string]$OutPath
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$installerConf = Get-Content (Join-Path $root 'installer\src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
$version = $installerConf.version

if ($RebuildApp -or -not (Test-Path (Join-Path $root 'Aura.exe'))) {
  Write-Host '[1/3] Building Aura main app...' -ForegroundColor Cyan
  npm run build
  if ($LASTEXITCODE) { throw "Frontend build failed" }
  Push-Location (Join-Path $root 'src-tauri')
  try {
    cargo build --release
    if ($LASTEXITCODE) { throw "Aura build failed" }
  } finally {
    Pop-Location
  }
  Copy-Item (Join-Path $root 'src-tauri\target\release\aura-folders.exe') (Join-Path $root 'Aura.exe') -Force
}

Write-Host '[2/3] Building Material 3 installer UI...' -ForegroundColor Cyan
npx vite build --config vite.installer.config.ts
if ($LASTEXITCODE) { throw "Installer UI build failed" }

Write-Host '[3/3] Compiling self-contained AuraSetup.exe...' -ForegroundColor Cyan
Push-Location (Join-Path $root 'installer\src-tauri')
try {
  cargo build --release
  if ($LASTEXITCODE) { throw "Installer build failed" }
} finally {
  Pop-Location
}

$builtExe = Join-Path $root 'installer\src-tauri\target\release\aura-installer.exe'
if (-not (Test-Path $builtExe)) {
  throw "Expected installer binary not found: $builtExe"
}

$releaseDir = Join-Path $root 'release'
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null

$targetExe = if ($OutPath) { $OutPath } else { Join-Path $releaseDir "Aura-Setup-$version.exe" }
Copy-Item $builtExe $targetExe -Force

$info = Get-Item $targetExe
$sizeMb = [Math]::Round($info.Length / 1MB, 2)
Write-Host "Packaged installer: $($info.FullName) ($sizeMb MB)" -ForegroundColor Green
