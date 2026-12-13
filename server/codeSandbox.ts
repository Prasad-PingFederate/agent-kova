import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import esbuild from 'esbuild';
import {
  MAX_VIRTUAL_FILE_BYTES,
  MAX_VIRTUAL_FILES,
  normalizeVirtualPath,
} from '../src/lib/codeDiff.ts';
import type {
  CodeDiagnostic,
  CodeVerifyResult,
  VirtualProjectFile,
} from '../src/lib/types.ts';

const execFileAsync = promisify(execFile);

const TEST_EXEC_TIMEOUT_MS = 6000;
const TEST_MAX_BUFFER_BYTES = 256 * 1024;

function getEsbuildLoader(filePath: string): esbuild.Loader | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.ts')) return 'ts';
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'js';
  if (lower.endsWith('.jsx')) return 'jsx';
  return null;
}

function isTestFilePath(filePath: string): boolean {
  return /\.(test|spec)\.(ts|tsx|js|mjs)$/i.test(filePath);
}

const DISALLOWED_SANDBOX_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  {
    regex: /\b(?:from\s+['"]|require\s*\(\s*['"]|import\s*\(\s*['"])(?:node:)?(?:fs|fs\/promises|child_process|net|tls|http|https|http2|dgram|dns|os|vm|worker_threads|cluster|inspector|module|perf_hooks|v8|repl)['"]/i,
    reason: 'Direct filesystem, network, OS, and subprocess Node modules are disabled in the sandbox.',
  },
  {
    regex: /\bprocess\s*\.\s*(?:binding|dlopen|mainModule|kill|chdir|setuid|setgid)\b/,
    reason: 'Low-level process manipulation is disabled in the sandbox.',
  },
  {
    regex: /\b(?:globalThis\.)?fetch\s*\(/,
    reason: 'Outbound network fetch calls are disabled in the offline code test sandbox.',
  },
];

export function scanSandboxSourceForUnsafeApis(
  files: Array<{ path: string; content: string }>,
): CodeDiagnostic[] {
  const issues: CodeDiagnostic[] = [];
  for (const file of files) {
    if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(file.path)) continue;
    for (const rule of DISALLOWED_SANDBOX_PATTERNS) {
      if (rule.regex.test(file.content)) {
        issues.push({
          path: file.path,
          line: 1,
          column: 1,
          message: `Sandbox security policy: ${rule.reason}`,
        });
      }
    }
  }
  return issues;
}

/**
 * Validates all virtual project files for syntax/type correctness via esbuild,
 * and if tests exist (and runTests !== false), executes them inside an isolated,
 * secret-scrubbed temporary sandbox directory using `execFile(process.execPath, ['--test', ...])`
 * with zero shell invocation and strict path traversal confinement.
 */
export async function verifyProjectInSandbox(
  rawFiles: VirtualProjectFile[],
  options: { runTests?: boolean } = {},
): Promise<CodeVerifyResult> {
  const startedAt = Date.now();
  const diagnostics: CodeDiagnostic[] = [];

  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    return {
      ok: false,
      syntaxOk: false,
      testsExecuted: false,
      testsPassed: false,
      exitCode: 1,
      durationMs: Math.max(1, Date.now() - startedAt),
      diagnostics: [{ path: '(project)', line: 1, column: 1, message: 'Project has no files.' }],
      stdout: '',
      stderr: 'Project has no files to verify.',
      summary: 'No files to verify.',
    };
  }

  if (rawFiles.length > MAX_VIRTUAL_FILES) {
    return {
      ok: false,
      syntaxOk: false,
      testsExecuted: false,
      testsPassed: false,
      exitCode: 1,
      durationMs: Math.max(1, Date.now() - startedAt),
      diagnostics: [
        {
          path: '(project)',
          line: 1,
          column: 1,
          message: `Project exceeds limit of ${MAX_VIRTUAL_FILES} files.`,
        },
      ],
      stdout: '',
      stderr: `Maximum of ${MAX_VIRTUAL_FILES} files allowed in sandbox.`,
      summary: 'Project exceeds file count limit.',
    };
  }

  const normalizedFiles: Array<{ path: string; content: string }> = [];
  const seenPaths = new Set<string>();

  for (const file of rawFiles) {
    let safePath: string;
    try {
      safePath = normalizeVirtualPath(file.path);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diagnostics.push({
        path: String(file.path ?? '(unknown)'),
        line: 1,
        column: 1,
        message: msg,
      });
      continue;
    }

    if (seenPaths.has(safePath)) {
      diagnostics.push({
        path: safePath,
        line: 1,
        column: 1,
        message: `Duplicate file path "${safePath}".`,
      });
      continue;
    }
    seenPaths.add(safePath);

    const content = typeof file.content === 'string' ? file.content : '';
    if (Buffer.byteLength(content, 'utf8') > MAX_VIRTUAL_FILE_BYTES) {
      diagnostics.push({
        path: safePath,
        line: 1,
        column: 1,
        message: `File exceeds ${MAX_VIRTUAL_FILE_BYTES} bytes.`,
      });
      continue;
    }

    normalizedFiles.push({ path: safePath, content });
  }

  const securityDiagnostics = scanSandboxSourceForUnsafeApis(normalizedFiles);
  diagnostics.push(...securityDiagnostics);

  if (diagnostics.length > 0) {
    return {
      ok: false,
      syntaxOk: false,
      testsExecuted: false,
      testsPassed: false,
      exitCode: 1,
      durationMs: Math.max(1, Date.now() - startedAt),
      diagnostics,
      stdout: '',
      stderr: diagnostics.map((d) => `${d.path}:${d.line}:${d.column} ${d.message}`).join('\n'),
      summary: `Blocked by ${diagnostics.length} path/security validation error(s).`,
    };
  }

  // Phase 1: Fast syntax/parse verification via esbuild + JSON.parse
  for (const file of normalizedFiles) {
    if (file.path.toLowerCase().endsWith('.json')) {
      try {
        JSON.parse(file.content);
      } catch (err) {
        diagnostics.push({
          path: file.path,
          line: 1,
          column: 1,
          message: err instanceof Error ? err.message : 'Invalid JSON',
        });
      }
      continue;
    }

    const loader = getEsbuildLoader(file.path);
    if (!loader) continue;

    try {
      await esbuild.transform(file.content, {
        loader,
        sourcefile: file.path,
        target: 'node22',
      });
    } catch (err) {
      const buildErr = err as {
        errors?: Array<{
          text: string;
          location?: { line?: number; column?: number } | null;
        }>;
      };
      if (Array.isArray(buildErr?.errors) && buildErr.errors.length > 0) {
        for (const item of buildErr.errors.slice(0, 6)) {
          diagnostics.push({
            path: file.path,
            line: item.location?.line ?? 1,
            column: (item.location?.column ?? 0) + 1,
            message: item.text,
          });
        }
      } else {
        diagnostics.push({
          path: file.path,
          line: 1,
          column: 1,
          message: err instanceof Error ? err.message : 'Syntax error',
        });
      }
    }
  }

  if (diagnostics.length > 0) {
    return {
      ok: false,
      syntaxOk: false,
      testsExecuted: false,
      testsPassed: false,
      exitCode: 1,
      durationMs: Math.max(1, Date.now() - startedAt),
      diagnostics,
      stdout: '',
      stderr: diagnostics
        .map((d) => `${d.path}:${d.line}:${d.column} — ${d.message}`)
        .join('\n'),
      summary: `Syntax check failed with ${diagnostics.length} diagnostic(s).`,
    };
  }

  const testFiles = normalizedFiles.filter((f) => isTestFilePath(f.path));
  const shouldRunTests = options.runTests !== false && testFiles.length > 0;

  if (!shouldRunTests) {
    return {
      ok: true,
      syntaxOk: true,
      testsExecuted: false,
      testsPassed: true,
      exitCode: 0,
      durationMs: Math.max(1, Date.now() - startedAt),
      diagnostics: [],
      stdout: `Syntax & parse check passed across ${normalizedFiles.length} file(s).${
        testFiles.length === 0 ? ' (No *.test.ts/*.test.js files found to execute.)' : ''
      }`,
      stderr: '',
      summary: `Syntax OK (${normalizedFiles.length} files, no test suite detected).`,
    };
  }

  // Phase 2: Isolated temporary sandbox for real `node --test` execution
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kova-sandbox-'));
  const resolvedRoot = path.resolve(tmpDir);

  try {
    // Write virtual files with strict path confinement
    for (const file of normalizedFiles) {
      const targetPath = path.resolve(resolvedRoot, file.path);
      if (!targetPath.startsWith(resolvedRoot + path.sep)) {
        throw new Error(`Path traversal attempt blocked for "${file.path}".`);
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, file.content, 'utf8');
    }

    const compiledDir = path.join(resolvedRoot, '__kova_compiled__');
    fs.mkdirSync(compiledDir, { recursive: true });

    const compiledEntryPaths: string[] = [];

    for (let idx = 0; idx < testFiles.length; idx++) {
      const tf = testFiles[idx];
      const absEntry = path.resolve(resolvedRoot, tf.path);
      const outFile = path.join(compiledDir, `suite_${idx}.mjs`);
      try {
        await esbuild.build({
          entryPoints: [absEntry],
          outfile: outFile,
          bundle: true,
          platform: 'node',
          format: 'esm',
          target: 'node22',
          absWorkingDir: resolvedRoot,
          packages: 'external',
          nodePaths: [],
          logLevel: 'silent',
        });
        compiledEntryPaths.push(outFile);
      } catch (err) {
        const buildErr = err as {
          errors?: Array<{
            text: string;
            location?: { file?: string; line?: number; column?: number } | null;
          }>;
        };
        if (Array.isArray(buildErr?.errors) && buildErr.errors.length > 0) {
          for (const item of buildErr.errors.slice(0, 6)) {
            diagnostics.push({
              path: item.location?.file || tf.path,
              line: item.location?.line ?? 1,
              column: (item.location?.column ?? 0) + 1,
              message: item.text,
            });
          }
        } else {
          diagnostics.push({
            path: tf.path,
            line: 1,
            column: 1,
            message: err instanceof Error ? err.message : 'Failed to bundle test suite.',
          });
        }
      }
    }

    if (diagnostics.length > 0) {
      return {
        ok: false,
        syntaxOk: false,
        testsExecuted: false,
        testsPassed: false,
        exitCode: 1,
        durationMs: Math.max(1, Date.now() - startedAt),
        diagnostics,
        stdout: '',
        stderr: diagnostics.map((d) => `${d.path}:${d.line}:${d.column} — ${d.message}`).join('\n'),
        summary: `Bundle/import resolution failed (${diagnostics.length} error(s)).`,
      };
    }

    // Secret-scrubbed minimal environment: host API keys and secrets are NEVER passed to user code.
    const cleanEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'test',
      NO_COLOR: '1',
      TZ: 'UTC',
    };

    try {
      const nodeMajor = Number(process.versions.node.split('.')[0]) || 0;
      const realRoot = fs.realpathSync(resolvedRoot);
      const runnerPath = path.join(realRoot, '__kova_compiled__', '__kova_runner__.mjs');
      const runnerImports = compiledEntryPaths
        .map((p) => {
          const rel = path.relative(path.dirname(runnerPath), p).replace(/\\/g, '/');
          return `import ${JSON.stringify(rel.startsWith('.') ? rel : `./${rel}`)};`;
        })
        .join('\n');
      fs.writeFileSync(runnerPath, `${runnerImports}\n`, 'utf8');

      const execArgs =
        nodeMajor >= 22
          ? ['--permission', `--allow-fs-read=${realRoot}`, runnerPath]
          : ['--test', ...compiledEntryPaths];
      const { stdout, stderr } = await execFileAsync(
        process.execPath,
        execArgs,
        {
          cwd: realRoot,
          timeout: TEST_EXEC_TIMEOUT_MS,
          maxBuffer: TEST_MAX_BUFFER_BYTES,
          env: cleanEnv,
        },
      );

      const cleanStdout = String(stdout ?? '').replaceAll(resolvedRoot, '.').trim().slice(0, 14_000);
      const cleanStderr = String(stderr ?? '').replaceAll(resolvedRoot, '.').trim().slice(0, 8_000);

      return {
        ok: true,
        syntaxOk: true,
        testsExecuted: true,
        testsPassed: true,
        exitCode: 0,
        durationMs: Math.max(1, Date.now() - startedAt),
        diagnostics: [],
        stdout: cleanStdout || 'All tests passed.',
        stderr: cleanStderr,
        summary: `All ${testFiles.length} test suite${testFiles.length === 1 ? '' : 's'} passed in ${Math.max(1, Date.now() - startedAt)}ms.`,
      };
    } catch (err) {
      const execErr = err as {
        code?: number | string;
        killed?: boolean;
        signal?: string;
        stdout?: string;
        stderr?: string;
        message?: string;
      };
      const timedOut = Boolean(execErr.killed) || execErr.signal === 'SIGTERM';
      const cleanStdout = String(execErr.stdout ?? '')
        .replaceAll(resolvedRoot, '.')
        .trim()
        .slice(0, 14_000);
      const cleanStderr = String(execErr.stderr ?? execErr.message ?? '')
        .replaceAll(resolvedRoot, '.')
        .trim()
        .slice(0, 8_000);
      const exitCode = typeof execErr.code === 'number' ? execErr.code : 1;

      return {
        ok: false,
        syntaxOk: true,
        testsExecuted: true,
        testsPassed: false,
        exitCode,
        durationMs: Math.max(1, Date.now() - startedAt),
        diagnostics: [],
        stdout: cleanStdout,
        stderr: timedOut
          ? `Execution timed out after ${TEST_EXEC_TIMEOUT_MS}ms.\n${cleanStderr}`.trim()
          : cleanStderr,
        summary: timedOut
          ? `Test execution timed out (${TEST_EXEC_TIMEOUT_MS}ms limit).`
          : `Tests failed (exit code ${exitCode}).`,
      };
    }
  } finally {
    fs.rmSync(resolvedRoot, { recursive: true, force: true });
  }
}
