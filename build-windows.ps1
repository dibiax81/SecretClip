<#
  SecretClip — Windows desktop app build.
  Usage (PowerShell, in the project folder):
      powershell -ExecutionPolicy Bypass -File .\build-windows.ps1
  The first time it installs the prerequisites with winget (Rust, Visual Studio Build Tools C++, Node.js).
  Result:
      src-tauri\target\release\secretclip.exe                      (portable executable)
      src-tauri\target\release\bundle\nsis\SecretClip_*_x64-setup.exe  (installer)
#>
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Has($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
              [Environment]::GetEnvironmentVariable('Path', 'User') + ";$env:USERPROFILE\.cargo\bin"
}

Write-Host "== SecretClip: checking prerequisites ==" -ForegroundColor Cyan
if (-not (Has winget)) { throw "winget not found: install 'App Installer' from the Microsoft Store." }

# Visual Studio Build Tools (MSVC C++ compiler + Windows SDK), required by Rust on Windows
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$hasMsvc = (Test-Path $vswhere) -and (& $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
if (-not $hasMsvc) {
  Write-Host "Installing Visual Studio Build Tools (C++)... (a few minutes, ~3 GB)" -ForegroundColor Yellow
  winget install --id Microsoft.VisualStudio.2022.BuildTools -e --accept-source-agreements --accept-package-agreements `
    --override "--quiet --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
}

if (-not (Has cargo)) {
  Write-Host "Installing Rust (rustup)..." -ForegroundColor Yellow
  winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements
  Refresh-Path
  rustup default stable
}

if (-not (Has npm)) {
  Write-Host "Installing Node.js LTS..." -ForegroundColor Yellow
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  Refresh-Path
}

Refresh-Path
Write-Host "rustc: $(rustc --version)   node: $(node --version)" -ForegroundColor DarkGray

Write-Host "== npm dependencies ==" -ForegroundColor Cyan
npm install --no-audit --no-fund

Write-Host "== Build (5-10 minutes the first time) ==" -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Build failed" }

$exe = Join-Path $PSScriptRoot 'src-tauri\target\release\secretclip.exe'
$setup = Get-ChildItem (Join-Path $PSScriptRoot 'src-tauri\target\release\bundle\nsis') -Filter *.exe | Select-Object -First 1
Write-Host ""
Write-Host "Done!" -ForegroundColor Green
Write-Host "  Executable: $exe"
if ($setup) { Write-Host "  Installer:  $($setup.FullName)" }
