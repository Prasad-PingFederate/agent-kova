export const LOCAL_BRIDGE_DEFAULT_URL = 'http://127.0.0.1:47821';

export interface LocalBridgeHealth {
  ok: boolean;
  platform?: string;
  hostname?: string;
  cwd?: string;
  nodeVersion?: string;
  capabilities?: string[];
  error?: string;
}

export interface LocalBridgeDesktopResult {
  ok: boolean;
  executedCount: number;
  results: Array<{ stepIndex: number; action: string; ok: boolean; detail: string }>;
  error?: string;
}

export interface LocalBridgeExecResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  cwd?: string;
}

export function generateBridgeToken(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  let out = 'kova_';
  for (let i = 0; i < 20; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function buildLocalBridgeRunnerScript(options?: {
  port?: number;
  token?: string;
}): string {
  const port = Math.min(65535, Math.max(1024, Math.round(options?.port ?? 47821)));
  const token = (options?.token || 'kova-local-token').replace(/[^A-Za-z0-9_-]/g, '');

  return `#!/usr/bin/env node
/**
 * Kova Local OS & Browser Companion Bridge (kova-local-bridge.mjs)
 * Runs strictly on loopback 127.0.0.1:${port} so Kova can execute real local shell
 * commands and inspect local files in your current directory when authorized.
 *
 * Usage:
 *   node kova-local-bridge.mjs
 */
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = ${port};
const TOKEN = process.env.KOVA_BRIDGE_TOKEN || '${token}';
const ROOT_DIR = process.cwd();

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Kova-Token',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
  });
}

function resolveSafePath(relPath = '.') {
  const target = path.resolve(ROOT_DIR, relPath);
  if (target !== ROOT_DIR && !target.startsWith(ROOT_DIR + path.sep)) {
    throw new Error('Path traversal outside bridge working directory is blocked.');
  }
  return target;
}

const ALLOWLIST_APPS = {
  calendar: { win: 'outlookcal:', mac: 'Calendar', linux: 'gnome-calendar' },
  mail: { win: 'mailto:', mac: 'Mail', linux: 'thunderbird' },
  calculator: { win: 'calc.exe', mac: 'Calculator', linux: 'gnome-calculator' },
  notes: { win: 'notepad.exe', mac: 'Notes', linux: 'gedit' },
  notepad: { win: 'notepad.exe', mac: 'TextEdit', linux: 'gedit' },
  textedit: { win: 'notepad.exe', mac: 'TextEdit', linux: 'gedit' },
  files: { win: 'explorer.exe', mac: 'Finder', linux: 'nautilus' },
  browser: { win: 'https://www.google.com', mac: 'Safari', linux: 'https://www.google.com' },
  settings: { win: 'ms-settings:', mac: 'System Settings', linux: 'gnome-control-center' },
  music: { win: 'spotify:', mac: 'Music', linux: 'rhythmbox' },
  camera: { win: 'microsoft.windows.camera:', mac: 'Photo Booth', linux: 'cheese' },
  spotify: { win: 'spotify:', mac: 'Spotify', linux: 'spotify' },
  chrome: { win: 'chrome.exe', mac: 'Google Chrome', linux: 'google-chrome' },
  edge: { win: 'msedge.exe', mac: 'Microsoft Edge', linux: 'microsoft-edge' },
  vscode: { win: 'code', mac: 'Visual Studio Code', linux: 'code' },
  slack: { win: 'slack:', mac: 'Slack', linux: 'slack' },
  teams: { win: 'msteams:', mac: 'Microsoft Teams', linux: 'teams' },
  terminal: { win: 'wt.exe', mac: 'Terminal', linux: 'x-terminal-emulator' },
  word: { win: 'winword.exe', mac: 'Microsoft Word', linux: 'libreoffice' },
  excel: { win: 'excel.exe', mac: 'Microsoft Excel', linux: 'libreoffice' },
  desktop: { win: '%USERPROFILE%\\\\Desktop', mac: path.join(os.homedir(), 'Desktop'), linux: path.join(os.homedir(), 'Desktop') },
  downloads: { win: '%USERPROFILE%\\\\Downloads', mac: path.join(os.homedir(), 'Downloads'), linux: path.join(os.homedir(), 'Downloads') },
  documents: { win: '%USERPROFILE%\\\\Documents', mac: path.join(os.homedir(), 'Documents'), linux: path.join(os.homedir(), 'Documents') },
  pictures: { win: '%USERPROFILE%\\\\Pictures', mac: path.join(os.homedir(), 'Pictures'), linux: path.join(os.homedir(), 'Pictures') },
  videos: { win: '%USERPROFILE%\\\\Videos', mac: path.join(os.homedir(), 'Videos'), linux: path.join(os.homedir(), 'Videos') },
};

function runPowerShellEncoded(script) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
    });
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Desktop helper timed out'));
    }, 8000);
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(err.trim() || 'PowerShell desktop action failed'));
    });
  });
}

function escapeWinSendKeys(text) {
  return String(text || '').replace(/([+^%~(){}\\[\\]])/g, '{$1}');
}

function toWinSendKeysChord(chord) {
  const parts = String(chord || '').toLowerCase().split('+').filter(Boolean);
  if (!parts.length) return '';
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  let prefix = '';
  for (const m of mods) {
    if (m === 'ctrl' || m === 'primary') prefix += '^';
    else if (m === 'alt') prefix += '%';
    else if (m === 'shift') prefix += '+';
  }
  const keyMap = {
    enter: '{ENTER}',
    escape: '{ESC}',
    tab: '{TAB}',
    backspace: '{BS}',
    delete: '{DEL}',
    space: ' ',
    up: '{UP}',
    down: '{DOWN}',
    left: '{LEFT}',
    right: '{RIGHT}',
    home: '{HOME}',
    end: '{END}',
    pageup: '{PGUP}',
    pagedown: '{PGDN}',
  };
  const mappedKey = keyMap[key] || (key.length === 1 ? key : '{' + key.toUpperCase() + '}');
  return prefix + mappedKey;
}

async function executeOpenSkyStep(step) {
  const action = step?.action;
  const plat = os.platform();

  if (['label', 'box', 'line', 'copy_region', 'record'].includes(action)) {
    return 'Rendered overlay mark: ' + (step.text || action);
  }
  if (action === 'wait') {
    const ms = Math.min(15000, Math.max(200, Math.round((Number(step.seconds) || 1) * 1000)));
    await new Promise((r) => setTimeout(r, ms));
    return 'Waited ' + ms + 'ms';
  }
  if (action === 'open') {
    const entry = ALLOWLIST_APPS[String(step.text || '').toLowerCase()];
    if (!entry) throw new Error('App not allow-listed: ' + step.text);
    if (plat === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', entry.win], { detached: true, stdio: 'ignore' }).unref();
    } else if (plat === 'darwin') {
      spawn('open', ['-a', entry.mac], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [entry.linux], { detached: true, stdio: 'ignore' }).unref();
    }
    return 'Opened ' + step.text;
  }
  if (plat === 'win32') {
    const winMouseHeader = \`
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class KovaInput {
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(int dwFlags, int dx, int dy, int dwData, int dwExtraInfo);
}
"@
\`;
    if (['move', 'click', 'double_click', 'right_click'].includes(action)) {
      const nx = Math.max(0, Math.min(1000, Number(step.x)));
      const ny = Math.max(0, Math.min(1000, Number(step.y)));
      const clickLines =
        action === 'click'
          ? '[KovaInput]::mouse_event(0x0002,0,0,0,0); Start-Sleep -Milliseconds 35; [KovaInput]::mouse_event(0x0004,0,0,0,0)'
          : action === 'double_click'
            ? '[KovaInput]::mouse_event(0x0002,0,0,0,0); [KovaInput]::mouse_event(0x0004,0,0,0,0); Start-Sleep -Milliseconds 50; [KovaInput]::mouse_event(0x0002,0,0,0,0); [KovaInput]::mouse_event(0x0004,0,0,0,0)'
            : action === 'right_click'
              ? '[KovaInput]::mouse_event(0x0008,0,0,0,0); Start-Sleep -Milliseconds 35; [KovaInput]::mouse_event(0x0010,0,0,0,0)'
              : '';
      await runPowerShellEncoded(\`\${winMouseHeader}
$w = [KovaInput]::GetSystemMetrics(0)
$h = [KovaInput]::GetSystemMetrics(1)
$px = [int][Math]::Round(($w * \${nx}) / 1000.0)
$py = [int][Math]::Round(($h * \${ny}) / 1000.0)
[KovaInput]::SetCursorPos($px, $py)
Start-Sleep -Milliseconds 40
\${clickLines}
\`);
      return action + ' at (' + nx + ', ' + ny + ')';
    }
    if (action === 'scroll') {
      const dy = Math.max(-3000, Math.min(3000, Number(step.dy) || 0));
      const wheel = Math.round(-dy * 1.2);
      await runPowerShellEncoded(\`\${winMouseHeader}
[KovaInput]::mouse_event(0x0800, 0, 0, \${wheel}, 0)
\`);
      return 'Scrolled dy=' + dy;
    }
    if (action === 'type' || action === 'press') {
      const seq = action === 'type' ? escapeWinSendKeys(step.text) : toWinSendKeysChord(step.text);
      const b64Seq = Buffer.from(seq, 'utf8').toString('base64');
      await runPowerShellEncoded(\`Add-Type -AssemblyName System.Windows.Forms
$txt = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("\${b64Seq}"))
[System.Windows.Forms.SendKeys]::SendWait($txt)
\`);
      return action + ': ' + String(step.text || '').slice(0, 40);
    }
  }
  throw new Error('Desktop action "' + action + '" requires native driver support on ' + plat);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 204, {});
  }

  const providedToken = req.headers['x-kova-token'];
  if (providedToken !== TOKEN) {
    return sendJson(res, 401, { ok: false, error: 'Invalid or missing X-Kova-Token' });
  }

  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(res, 200, {
      ok: true,
      platform: os.platform(),
      hostname: os.hostname(),
      cwd: ROOT_DIR,
      nodeVersion: process.version,
      capabilities: ['fs', 'exec', 'opensky_desktop'],
    });
  }

  if (req.method === 'POST' && req.url === '/opensky/exec') {
    try {
      const body = await readJsonBody(req);
      const steps = Array.isArray(body.steps) ? body.steps.slice(0, 8) : [];
      if (!steps.length) {
        return sendJson(res, 400, { ok: false, error: 'steps array required' });
      }
      const results = [];
      for (let i = 0; i < steps.length; i += 1) {
        const st = steps[i];
        try {
          const detail = await executeOpenSkyStep(st);
          results.push({ stepIndex: i, action: String(st?.action || ''), ok: true, detail });
        } catch (err) {
          results.push({
            stepIndex: i,
            action: String(st?.action || ''),
            ok: false,
            detail: err instanceof Error ? err.message : String(err),
          });
          return sendJson(res, 200, { ok: false, executedCount: i, results, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return sendJson(res, 200, { ok: true, executedCount: results.length, results });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  if (req.method === 'POST' && req.url === '/fs/list') {
    try {
      const body = await readJsonBody(req);
      const dir = resolveSafePath(body.path || '.');
      const entries = await fs.readdir(dir, { withFileTypes: true });
      return sendJson(res, 200, {
        ok: true,
        entries: entries.slice(0, 200).map((e) => ({
          name: e.name,
          isDirectory: e.isDirectory(),
        })),
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && req.url === '/fs/read') {
    try {
      const body = await readJsonBody(req);
      const file = resolveSafePath(body.path);
      const content = await fs.readFile(file, 'utf-8');
      return sendJson(res, 200, { ok: true, content: content.slice(0, 200000) });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && req.url === '/exec') {
    try {
      const body = await readJsonBody(req);
      const command = String(body.command || '').trim();
      if (!command) {
        return sendJson(res, 400, { ok: false, error: 'Command required' });
      }
      const cwd = resolveSafePath(body.cwd || '.');
      const child = spawn(command, {
        cwd,
        shell: true,
        env: process.env,
      });

      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
      }, 30_000);

      child.stdout.on('data', (d) => {
        if (stdout.length < 64_000) stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        if (stderr.length < 32_000) stderr += d.toString();
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        sendJson(res, 200, {
          ok: code === 0,
          exitCode: code ?? 1,
          stdout,
          stderr,
          cwd,
        });
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(\`Kova Local OS Bridge listening on http://127.0.0.1:\${PORT}\`);
  console.log(\`Working directory: \${ROOT_DIR}\`);
  console.log(\`Token: \${TOKEN}\`);
});
`;
}

export async function probeLocalBridge(
  token: string,
  baseUrl = LOCAL_BRIDGE_DEFAULT_URL,
): Promise<LocalBridgeHealth> {
  if (!token.trim()) {
    return { ok: false, error: 'Bridge token is required.' };
  }
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${cleanUrl}/health`, {
      headers: { 'X-Kova-Token': token.trim() },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const data = (await res.json().catch(() => ({}))) as LocalBridgeHealth;
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Bridge returned HTTP ${res.status}` };
    }
    return data;
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Local OS Bridge not running on port 47821.',
    };
  }
}

export async function execLocalBridgeCommand(
  token: string,
  command: string,
  baseUrl = LOCAL_BRIDGE_DEFAULT_URL,
): Promise<LocalBridgeExecResult> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/exec`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Kova-Token': token.trim(),
    },
    body: JSON.stringify({ command }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<LocalBridgeExecResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Local OS Bridge exec failed (${res.status}).`);
  }
  return {
    ok: Boolean(data.ok),
    exitCode: typeof data.exitCode === 'number' ? data.exitCode : 1,
    stdout: String(data.stdout ?? ''),
    stderr: String(data.stderr ?? ''),
    cwd: data.cwd,
  };
}

export async function executeLocalBridgeDesktopSteps(
  token: string,
  steps: Array<Record<string, unknown>>,
  baseUrl = LOCAL_BRIDGE_DEFAULT_URL,
): Promise<LocalBridgeDesktopResult> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/opensky/exec`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Kova-Token': token.trim(),
    },
    body: JSON.stringify({ steps }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<LocalBridgeDesktopResult>;
  if (!res.ok) {
    throw new Error(data.error || `Local OS Bridge desktop exec failed (${res.status}).`);
  }
  return {
    ok: Boolean(data.ok),
    executedCount: typeof data.executedCount === 'number' ? data.executedCount : 0,
    results: Array.isArray(data.results) ? data.results : [],
    error: data.error,
  };
}
