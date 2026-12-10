import vm from 'node:vm';
import { redactSecrets } from './policy';

export interface SandboxResult {
  ok: boolean;
  result?: string;
  logs: string[];
  error?: string;
  durationMs: number;
}

/**
 * Executes pure JavaScript snippets in an isolated Node VM context
 * with no filesystem, network, or process access and a strict timeout.
 */
export function runSandboxedJs(code: string, timeoutMs = 1500): SandboxResult {
  const start = Date.now();
  const logs: string[] = [];

  const safeConsole = {
    log: (...args: unknown[]) => {
      logs.push(args.map((a) => formatValue(a)).join(' '));
    },
    warn: (...args: unknown[]) => {
      logs.push(`[warn] ${args.map((a) => formatValue(a)).join(' ')}`);
    },
    error: (...args: unknown[]) => {
      logs.push(`[error] ${args.map((a) => formatValue(a)).join(' ')}`);
    },
  };

  const sandbox = {
    console: safeConsole,
    Math,
    JSON,
    Date,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Map,
    Set,
  };

  try {
    const context = vm.createContext(sandbox);
    const script = new vm.Script(`"use strict";\n${code}`);
    const rawResult = script.runInContext(context, { timeout: timeoutMs });
    return {
      ok: true,
      result: redactSecrets(formatValue(rawResult)),
      logs: logs.slice(0, 50).map(redactSecrets),
      durationMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      logs: logs.slice(0, 50).map(redactSecrets),
      error: redactSecrets(err instanceof Error ? err.message : String(err)),
      durationMs: Date.now() - start,
    };
  }
}

function formatValue(val: unknown): string {
  if (val === undefined) return 'undefined';
  if (val === null) return 'null';
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}
