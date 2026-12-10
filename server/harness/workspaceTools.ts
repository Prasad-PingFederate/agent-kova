import fs from 'node:fs/promises';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { redactSecrets } from './policy';

const execAsync = promisify(exec);

const DEFAULT_WORKSPACE_ROOT = process.env.KOVA_WORKSPACE_ROOT
  ? path.resolve(process.env.KOVA_WORKSPACE_ROOT)
  : process.cwd();

function resolveSafePath(targetPath: string, root = DEFAULT_WORKSPACE_ROOT): string {
  const resolved = path.resolve(root, targetPath);
  if (!resolved.startsWith(root)) {
    throw new Error(`Access denied: "${targetPath}" escapes workspace root.`);
  }
  return resolved;
}

export async function workspaceReadFile(
  filePath: string,
  startLine = 1,
  endLine = 200,
): Promise<{ ok: boolean; content?: string; totalLines?: number; error?: string }> {
  try {
    const safePath = resolveSafePath(filePath);
    const raw = await fs.readFile(safePath, 'utf8');
    const lines = raw.split(/\r?\n/);
    const start = Math.max(1, startLine) - 1;
    const end = Math.min(lines.length, Math.max(start + 1, endLine));
    return {
      ok: true,
      content: redactSecrets(lines.slice(start, end).join('\n')),
      totalLines: lines.length,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function workspaceWriteFile(
  filePath: string,
  content: string,
): Promise<{ ok: boolean; bytesWritten?: number; error?: string }> {
  try {
    const safePath = resolveSafePath(filePath);
    await fs.mkdir(path.dirname(safePath), { recursive: true });
    await fs.writeFile(safePath, content, 'utf8');
    return { ok: true, bytesWritten: Buffer.byteLength(content, 'utf8') };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function workspaceRunCommand(
  command: string,
  timeoutMs = 15000,
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execAsync(command, {
      cwd: DEFAULT_WORKSPACE_ROOT,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
    });
    return {
      ok: true,
      stdout: redactSecrets(stdout).slice(0, 8000),
      stderr: redactSecrets(stderr).slice(0, 4000),
      exitCode: 0,
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number; message?: string };
    return {
      ok: false,
      stdout: redactSecrets(e.stdout ?? '').slice(0, 8000),
      stderr: redactSecrets(e.stderr ?? e.message ?? 'Command failed').slice(0, 4000),
      exitCode: typeof e.code === 'number' ? e.code : 1,
    };
  }
}
