export interface WindowsDesktopKitOptions {
  appUrl: string;
  appName?: string;
  enableOllamaCors?: boolean;
}

/**
 * Sanitizes the target app URL before embedding into generated Windows PowerShell / CMD launchers.
 */
export function sanitizeDesktopAppUrl(rawUrl: string): string {
  const fallback = 'https://www.agentkova.com';
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    return parsed.origin;
  } catch {
    return fallback;
  }
}

/**
 * Generates a standalone Windows PowerShell installer (.ps1) that creates Start Menu & Desktop
 * app shortcuts launching Kova as a native chromeless Windows desktop window (using Microsoft Edge
 * or Google Chrome app runtime) and optionally enables OLLAMA_ORIGINS="*" for local LLMs.
 */
export function buildWindowsInstallerPs1(options: WindowsDesktopKitOptions): string {
  const appUrl = sanitizeDesktopAppUrl(options.appUrl);
  const appName = (options.appName?.trim() || 'Kova Desktop').replace(/[^A-Za-z0-9 _-]/g, '');
  const enableCors = options.enableOllamaCors !== false;

  return `# ============================================================================
# ${appName} — Windows Desktop App Installer (Windows 10 / 11)
# Installs a standalone native desktop window shortcut + local LLM CORS setup.
# ============================================================================
$ErrorActionPreference = "Stop"

$AppName = "${appName}"
$AppUrl  = "${appUrl}"
$ProfileDir = Join-Path $env:LOCALAPPDATA "KovaDesktop\\Profile"
New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

# Locate Microsoft Edge or Google Chrome runtime on Windows
$BrowserCandidates = @(
  "$env:ProgramFiles (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",
  "$env:ProgramFiles (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe"
)

$BrowserExe = $BrowserCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $BrowserExe) {
  Write-Host "Microsoft Edge or Google Chrome is required to run Kova Desktop." -ForegroundColor Red
  exit 1
}

$LaunchArgs = "--app=$AppUrl --user-data-dir=\`"$ProfileDir\`" --window-size=1440,900"

$WshShell = New-Object -ComObject WScript.Shell
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$StartMenuDir = Join-Path $env:APPDATA "Microsoft\\Windows\\Start Menu\\Programs"

foreach ($TargetDir in @($DesktopDir, $StartMenuDir)) {
  $ShortcutPath = Join-Path $TargetDir "$AppName.lnk"
  $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
  $Shortcut.TargetPath = $BrowserExe
  $Shortcut.Arguments = $LaunchArgs
  $Shortcut.WorkingDirectory = $ProfileDir
  $Shortcut.Description = "Kova Autonomous AI Coding & Workspace Desktop App"
  $Shortcut.Save()
}

${
  enableCors
    ? `# Enable browser CORS access for local Ollama models (Qwen2.5-Coder, DeepSeek-R1, Llama 3.3)
[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "*", "User")
Write-Host "Configured OLLAMA_ORIGINS=* for your Windows user account (restart Ollama if running)." -ForegroundColor Cyan
`
    : ''
}
Write-Host ""
Write-Host "$AppName installed to Desktop and Start Menu!" -ForegroundColor Green
Write-Host "Launching $AppName..." -ForegroundColor Cyan
Start-Process -FilePath $BrowserExe -ArgumentList $LaunchArgs
`;
}

/**
 * Generates a double-click zero-install Windows launcher (.cmd) so users can run Kova
 * immediately in a standalone desktop window without PowerShell execution policy friction.
 */
export function buildWindowsQuickLauncherCmd(options: WindowsDesktopKitOptions): string {
  const appUrl = sanitizeDesktopAppUrl(options.appUrl);
  const enableCors = options.enableOllamaCors !== false;

  return `@echo off
title Kova Desktop Launcher
set "KOVA_URL=${appUrl}"
set "KOVA_PROFILE=%LOCALAPPDATA%\\KovaDesktop\\Profile"
if not exist "%KOVA_PROFILE%" mkdir "%KOVA_PROFILE%"

${
  enableCors
    ? `REM Allow Kova Desktop to talk to local Ollama models on this Windows PC
setx OLLAMA_ORIGINS "*" >nul 2>&1
`
    : ''
}
if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (
  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%KOVA_URL%" --user-data-dir="%KOVA_PROFILE%" --window-size=1440,900
  exit /b 0
)
if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (
  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%KOVA_URL%" --user-data-dir="%KOVA_PROFILE%" --window-size=1440,900
  exit /b 0
)
if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (
  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%KOVA_URL%" --user-data-dir="%KOVA_PROFILE%" --window-size=1440,900
  exit /b 0
)

start "" "%KOVA_URL%"
exit /b 0
`;
}

/**
 * Generates a ready-to-run self-hosted Windows local server script (.cmd) for developers who
 * cloned the Kova GitHub repo and want to run the entire backend + frontend 100% locally.
 */
export function buildWindowsSelfHostCmd(): string {
  return `@echo off
title Kova Local Studio Server (Windows)
echo ======================================================
echo   Kova Local Desktop & Local LLM Server
echo ======================================================
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 20+ is required. Download from https://nodejs.org
  pause
  exit /b 1
)
setx OLLAMA_ORIGINS "*" >nul 2>&1
echo Installing dependencies (if needed)...
call npm install
echo Building production bundle...
call npm run build
echo Starting Kova on http://localhost:3000 ...
start "" msedge --app=http://localhost:3000 --window-size=1440,900
set NODE_ENV=production
call npx tsx server.ts
pause
`;
}
