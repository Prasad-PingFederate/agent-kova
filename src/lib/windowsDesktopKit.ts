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

$LaunchArgs = "--app=$AppUrl --user-data-dir=\`"$ProfileDir\`" --window-size=1440,900 --disable-features=LocalNetworkAccessChecks"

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
  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%KOVA_URL%" --user-data-dir="%KOVA_PROFILE%" --window-size=1440,900 --disable-features=LocalNetworkAccessChecks
  exit /b 0
)
if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (
  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%KOVA_URL%" --user-data-dir="%KOVA_PROFILE%" --window-size=1440,900 --disable-features=LocalNetworkAccessChecks
  exit /b 0
)
if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (
  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%KOVA_URL%" --user-data-dir="%KOVA_PROFILE%" --window-size=1440,900 --disable-features=LocalNetworkAccessChecks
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

/**
 * Generates a 1-click double-clickable Windows batch script (.cmd) that cleanly stops any
 * running Ollama tray/server processes (avoiding port 11434 bind conflicts), permanently sets
 * OLLAMA_ORIGINS="*" and OLLAMA_HOST="127.0.0.1:11434", restarts Ollama with CORS active,
 * and verifies installed models via curl.
 */
export function buildWindowsFixOllamaCorsCmd(): string {
  return `@echo off
title Fix Ollama Local LLM Access for Kova (Windows)
echo ============================================================
echo   Kova — Fix Ollama Browser Access (CORS + Model Check)
echo ============================================================
echo.
echo [1/5] Stopping any existing Ollama tray / background process...
taskkill /IM "ollama app.exe" /F >nul 2>&1
taskkill /IM "Ollama.exe" /F >nul 2>&1
taskkill /IM ollama.exe /F >nul 2>&1
timeout /t 2 /nobreak >nul

echo [2/5] Setting OLLAMA_ORIGINS=* for all browsers...
setx OLLAMA_ORIGINS "*" >nul
set "OLLAMA_ORIGINS=*"

echo [3/5] Starting Ollama with CORS enabled...
where ollama >nul 2>&1
if errorlevel 1 (
  echo.
  echo ERROR: Ollama CLI was not found on PATH.
  echo Download Ollama from: https://ollama.com/download
  pause
  exit /b 1
)
start "Ollama Server (CORS Enabled)" cmd /k "set OLLAMA_ORIGINS=*&& ollama serve"
timeout /t 3 /nobreak >nul

echo [4/5] Verifying CORS headers on localhost & 127.0.0.1:11434 ...
curl -si -X OPTIONS http://127.0.0.1:11434/api/tags -H "Origin: https://www.agentkova.com" -H "Access-Control-Request-Method: GET" | findstr /I "HTTP/ Access-Control-Allow-Origin"
echo.
echo [5/5] Checking installed Ollama models...
ollama list | findstr /R /C:":" >nul 2>&1
if errorlevel 1 (
  echo No models found yet! Pulling fast starter model qwen2.5-coder:3b (1.9 GB)...
  ollama pull qwen2.5-coder:3b
) else (
  ollama list
)
echo.
echo ============================================================
echo   DONE! Keep the Ollama Server window open.
echo   1) Return to Kova and click "Scan Models".
echo   2) In Chrome/Edge on https://www.agentkova.com:
echo      Click the tune/lock icon left of the URL bar and turn ON
echo      "Local network access", then reload!
echo   3) In Firefox: use http://localhost:11434 and turn off
echo      HTTPS-Only Mode / Tracking Protection for www.agentkova.com.
echo ============================================================
pause
`;
}

