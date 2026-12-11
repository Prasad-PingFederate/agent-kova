export const LOCAL_BRIDGE_DEFAULT_URL = 'http://127.0.0.1:47821';

export interface LocalBridgeHealth {
  ok: boolean;
  platform?: string;
  hostname?: string;
  cwd?: string;
  nodeVersion?: string;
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
    });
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
