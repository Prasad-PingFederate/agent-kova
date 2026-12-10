import { inferLanguageFromPath } from './codeDiff';
import type {
  CodeAuditResult,
  CodeDefect,
  CodeFeatureModule,
  CodeSymbolInfo,
  CodeVerifyResult,
  VirtualProjectFile,
} from './types';

function isTestPath(filePath: string): boolean {
  return /\.(test|spec)\.(ts|tsx|js|jsx|mjs)$/i.test(filePath);
}

function isCodeSourcePath(filePath: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs)$/i.test(filePath) && !isTestPath(filePath);
}

function normalizeBaseModuleName(filePath: string): string {
  return filePath
    .replace(/\.(test|spec)\.(ts|tsx|js|jsx|mjs)$/i, '')
    .replace(/\.(ts|tsx|js|jsx|mjs)$/i, '')
    .toLowerCase();
}

/**
 * Extracts exported functions, classes, interfaces, types, constants, and HTML/DOM handlers
 * across project files so Kova and the user can map implemented features and test coverage.
 */
export function discoverProjectFeatures(files: VirtualProjectFile[]): CodeFeatureModule[] {
  const testFiles = files.filter((f) => isTestPath(f.path));
  const testLookup = new Map<string, string>();

  for (const tf of testFiles) {
    testLookup.set(normalizeBaseModuleName(tf.path), tf.path);
  }

  return files
    .slice()
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => {
      const normalizedLines = file.content.replace(/\r\n/g, '\n').split('\n');
      const symbols: CodeSymbolInfo[] = [];
      const lang = file.language || inferLanguageFromPath(file.path);

      if (/\.(ts|tsx|js|jsx|mjs)$/i.test(file.path)) {
        for (let i = 0; i < normalizedLines.length; i++) {
          const line = normalizedLines[i];
          const lineNum = i + 1;

          const fnMatch = line.match(
            /^\s*(export\s+)?(async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/,
          );
          if (fnMatch) {
            symbols.push({
              name: fnMatch[3],
              kind: 'function',
              line: lineNum,
              exported: Boolean(fnMatch[1]),
            });
            continue;
          }

          const classMatch = line.match(/^\s*(export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
          if (classMatch) {
            symbols.push({
              name: classMatch[2],
              kind: 'class',
              line: lineNum,
              exported: Boolean(classMatch[1]),
            });
            continue;
          }

          const ifaceMatch = line.match(/^\s*(export\s+)?interface\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
          if (ifaceMatch) {
            symbols.push({
              name: ifaceMatch[2],
              kind: 'interface',
              line: lineNum,
              exported: Boolean(ifaceMatch[1]),
            });
            continue;
          }

          const typeMatch = line.match(/^\s*(export\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/);
          if (typeMatch) {
            symbols.push({
              name: typeMatch[2],
              kind: 'type',
              line: lineNum,
              exported: Boolean(typeMatch[1]),
            });
            continue;
          }

          const arrowExportMatch = line.match(
            /^\s*export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?\(/,
          );
          if (arrowExportMatch) {
            symbols.push({
              name: arrowExportMatch[1],
              kind: 'function',
              line: lineNum,
              exported: true,
            });
            continue;
          }

          const constExportMatch = line.match(/^\s*export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/);
          if (constExportMatch) {
            symbols.push({
              name: constExportMatch[1],
              kind: 'const',
              line: lineNum,
              exported: true,
            });
            continue;
          }

          const domListenerMatch = line.match(
            /([A-Za-z_$][A-Za-z0-9_$.]*)\.addEventListener\(\s*['"]([a-zA-Z]+)['"]/,
          );
          if (domListenerMatch) {
            symbols.push({
              name: `${domListenerMatch[1]}.${domListenerMatch[2]}`,
              kind: 'handler',
              line: lineNum,
              exported: false,
            });
          }
        }
      } else if (/\.html?$/i.test(file.path)) {
        for (let i = 0; i < normalizedLines.length; i++) {
          const line = normalizedLines[i];
          const idMatches = line.matchAll(/\bid=["']([A-Za-z0-9_-]+)["']/g);
          for (const m of idMatches) {
            symbols.push({
              name: `#${m[1]}`,
              kind: 'handler',
              line: i + 1,
              exported: true,
            });
          }
        }
      }

      const isTest = isTestPath(file.path);
      const baseKey = normalizeBaseModuleName(file.path);
      const matchedTest = isTest ? file.path : testLookup.get(baseKey);
      const hasRuntimeExports = symbols.some(
        (s) => s.exported && (s.kind === 'function' || s.kind === 'class'),
      );
      const isCodeSource = isCodeSourcePath(file.path);

      return {
        path: file.path,
        language: lang,
        lineCount: normalizedLines.length,
        isTestFile: isTest,
        hasTests: isTest || (isCodeSource ? Boolean(matchedTest) || !hasRuntimeExports : true),
        testFilePath: matchedTest,
        symbols: symbols.slice(0, 40),
      };
    });
}

function makeDefectId(path: string, ruleId: string, line: number): string {
  return `${path}:${ruleId}:${line}`;
}

/**
 * Deterministic 0-token static defect, security, reliability, and coverage scanner.
 */
export function auditProjectDefects(files: VirtualProjectFile[]): CodeAuditResult {
  const defects: CodeDefect[] = [];
  const features = discoverProjectFeatures(files);

  for (const file of files) {
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    const isCode = /\.(ts|tsx|js|jsx|mjs)$/i.test(file.path);
    const isHtml = /\.html?$/i.test(file.path);
    const isTest = isTestPath(file.path);

    if (isCode) {
      let inBlockComment = false;

      for (let idx = 0; idx < lines.length; idx++) {
        const rawLine = lines[idx];
        const lineNum = idx + 1;
        const trimmed = rawLine.trim();

        if (trimmed.startsWith('/*')) inBlockComment = true;
        if (inBlockComment) {
          if (trimmed.includes('*/')) inBlockComment = false;
          continue;
        }
        if (trimmed.startsWith('//')) {
          if (/\b(TODO|FIXME|BUG|HACK)\b/.test(trimmed)) {
            defects.push({
              id: makeDefectId(file.path, 'unresolved_marker', lineNum),
              path: file.path,
              line: lineNum,
              column: Math.max(1, rawLine.search(/\b(TODO|FIXME|BUG|HACK)\b/) + 1),
              severity: 'info',
              category: 'quality',
              ruleId: 'unresolved_marker',
              title: 'Unresolved TODO / FIXME marker',
              message: trimmed.slice(0, 140),
              suggestion: 'Implement the pending behavior or resolve the tracked defect.',
              snippet: trimmed,
            });
          }
          continue;
        }

        // 1. Dynamic code execution (eval / new Function)
        const evalMatch = rawLine.match(/\b(eval|Function)\s*\(/);
        if (evalMatch && !/\bnew\s+URL\(/.test(rawLine)) {
          const isNewFn = evalMatch[1] === 'Function' && /\bnew\s+Function\s*\(/.test(rawLine);
          if (evalMatch[1] === 'eval' || isNewFn) {
            defects.push({
              id: makeDefectId(file.path, 'unsafe_eval', lineNum),
              path: file.path,
              line: lineNum,
              column: Math.max(1, (evalMatch.index ?? 0) + 1),
              severity: 'critical',
              category: 'security',
              ruleId: 'unsafe_eval',
              title: 'Unsafe dynamic code evaluation',
              message: `Avoid "${evalMatch[1]}()" which permits arbitrary code execution.`,
              suggestion: 'Replace with explicit parsing, a safe expression evaluator, or switch/map dispatch.',
              snippet: trimmed,
            });
          }
        }

        // 2. Hardcoded API keys / secrets
        const secretMatch = rawLine.match(
          /(?:AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{20,}|(?:api[_-]?key|secret|token)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"])/i,
        );
        if (secretMatch && !isTest && !/example|placeholder|your[_-]?key/i.test(rawLine)) {
          defects.push({
            id: makeDefectId(file.path, 'hardcoded_secret', lineNum),
            path: file.path,
            line: lineNum,
            column: Math.max(1, (secretMatch.index ?? 0) + 1),
            severity: 'critical',
            category: 'security',
            ruleId: 'hardcoded_secret',
            title: 'Potential hardcoded credential or API key',
            message: 'Credentials or API tokens should never be embedded directly in source files.',
            suggestion: 'Load secrets via server-side environment variables (`process.env.*`).',
            snippet: trimmed,
          });
        }

        // 3. DOM XSS sinks (.innerHTML = / dangerouslySetInnerHTML)
        const innerHtmlMatch = rawLine.match(/(\.innerHTML\s*=|dangerouslySetInnerHTML)/);
        if (innerHtmlMatch) {
          // Flag unless assigned strictly empty string or static literal without template/concatenation
          const isStaticEmpty = /\.innerHTML\s*=\s*['"]['"]\s*;?/.test(rawLine);
          if (!isStaticEmpty) {
            defects.push({
              id: makeDefectId(file.path, 'dom_xss_sink', lineNum),
              path: file.path,
              line: lineNum,
              column: Math.max(1, (innerHtmlMatch.index ?? 0) + 1),
              severity: 'critical',
              category: 'security',
              ruleId: 'dom_xss_sink',
              title: 'Potential DOM XSS sink via HTML injection',
              message: 'Writing dynamic strings via innerHTML or dangerouslySetInnerHTML risks script injection.',
              suggestion: 'Use textContent, document.createElement(), or strict HTML entity escaping.',
              snippet: trimmed,
            });
          }
        }

        // 4. Empty catch blocks swallowing exceptions
        const emptyCatchSameLine = rawLine.match(/\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/);
        const catchOpenOnly =
          /\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/.test(trimmed) &&
          (lines[idx + 1]?.trim() === '}' || (lines[idx + 1]?.trim().startsWith('//') && lines[idx + 2]?.trim() === '}'));
        if (emptyCatchSameLine || catchOpenOnly) {
          defects.push({
            id: makeDefectId(file.path, 'empty_catch', lineNum),
            path: file.path,
            line: lineNum,
            column: Math.max(1, rawLine.indexOf('catch') + 1),
            severity: 'warning',
            category: 'reliability',
            ruleId: 'empty_catch',
            title: 'Empty catch block silently swallows errors',
            message: 'Silent catch blocks hide runtime failures and make debugging hard.',
            suggestion: 'Return a typed error result, rethrow with context, or explicitly handle the failure.',
            snippet: trimmed,
          });
        }

        // 5. Loose equality (== / !=) when not nullish check
        const looseEqMatch = rawLine.match(/[^=!<>](==|!=)[^=]/);
        if (looseEqMatch && !/(==|!=)\s*(null|undefined)\b/.test(rawLine)) {
          defects.push({
            id: makeDefectId(file.path, 'loose_equality', lineNum),
            path: file.path,
            line: lineNum,
            column: Math.max(1, (looseEqMatch.index ?? 0) + 2),
            severity: 'warning',
            category: 'reliability',
            ruleId: 'loose_equality',
            title: `Loose "${looseEqMatch[1]}" equality operator`,
            message: 'Coercive equality can cause subtle type-coercion bugs (e.g., "" == 0).',
            suggestion: 'Use strict equality (`===` or `!==`).',
            snippet: trimmed,
          });
        }

        // 6. Debugger statement
        if (/\bdebugger\b/.test(rawLine)) {
          defects.push({
            id: makeDefectId(file.path, 'debugger_statement', lineNum),
            path: file.path,
            line: lineNum,
            column: Math.max(1, rawLine.indexOf('debugger') + 1),
            severity: 'warning',
            category: 'quality',
            ruleId: 'debugger_statement',
            title: 'Leftover debugger breakpoint',
            message: 'Remove `debugger;` before shipping code.',
            suggestion: 'Delete the debugger statement.',
            snippet: trimmed,
          });
        }

        // 7. JSON.parse without apparent try/catch nearby
        if (/\bJSON\.parse\s*\(/.test(rawLine) && !isTest) {
          const contextWindow = lines.slice(Math.max(0, idx - 6), idx + 1).join('\n');
          if (!/\btry\s*\{/.test(contextWindow)) {
            defects.push({
              id: makeDefectId(file.path, 'unguarded_json_parse', lineNum),
              path: file.path,
              line: lineNum,
              column: Math.max(1, rawLine.indexOf('JSON.parse') + 1),
              severity: 'warning',
              category: 'reliability',
              ruleId: 'unguarded_json_parse',
              title: 'Unguarded JSON.parse() call',
              message: 'Malformed JSON input will throw an uncaught SyntaxError.',
              suggestion: 'Wrap JSON.parse() inside a try/catch block and return a safe fallback or error.',
              snippet: trimmed,
            });
          }
        }

        // 8. Non-null `any` escape hatch
        if (/\bas\s+any\b|:\s*any\b/.test(rawLine) && !isTest) {
          defects.push({
            id: makeDefectId(file.path, 'explicit_any', lineNum),
            path: file.path,
            line: lineNum,
            column: Math.max(1, rawLine.search(/\bany\b/) + 1),
            severity: 'info',
            category: 'quality',
            ruleId: 'explicit_any',
            title: 'Explicit TypeScript `any` weakens type safety',
            message: 'Using `any` disables compile-time checks around this value.',
            suggestion: 'Replace `any` with `unknown` + runtime narrowing or an explicit interface.',
            snippet: trimmed,
          });
        }
      }
    }

    if (isHtml) {
      for (let idx = 0; idx < lines.length; idx++) {
        const rawLine = lines[idx];
        const lineNum = idx + 1;
        if (/target=["']_blank["']/i.test(rawLine) && !/rel=["'][^"']*noopener/i.test(rawLine)) {
          defects.push({
            id: makeDefectId(file.path, 'unsafe_target_blank', lineNum),
            path: file.path,
            line: lineNum,
            column: Math.max(1, rawLine.indexOf('target=') + 1),
            severity: 'warning',
            category: 'security',
            ruleId: 'unsafe_target_blank',
            title: 'External link missing rel="noopener noreferrer"',
            message: 'Links with target="_blank" should set rel="noopener noreferrer".',
            suggestion: 'Add rel="noopener noreferrer" to the anchor tag.',
            snippet: rawLine.trim(),
          });
        }
        if (/on(?:click|load|error)=["']/i.test(rawLine)) {
          defects.push({
            id: makeDefectId(file.path, 'inline_dom_handler', lineNum),
            path: file.path,
            line: lineNum,
            column: Math.max(1, rawLine.search(/on(?:click|load|error)=/i) + 1),
            severity: 'warning',
            category: 'security',
            ruleId: 'inline_dom_handler',
            title: 'Inline HTML event attribute blocked by strict CSP',
            message: 'Inline event handlers violate script-src CSP and fail in hardened previews.',
            suggestion: 'Attach events cleanly in app.js via addEventListener().',
            snippet: rawLine.trim(),
          });
        }
      }
    }
  }

  // 9. Coverage gap check: exported runtime source modules without tests
  let untestedSourceCount = 0;
  for (const mod of features) {
    if (!mod.isTestFile && !mod.hasTests) {
      untestedSourceCount += 1;
      defects.push({
        id: makeDefectId(mod.path, 'missing_unit_tests', 1),
        path: mod.path,
        line: 1,
        column: 1,
        severity: 'warning',
        category: 'coverage',
        ruleId: 'missing_unit_tests',
        title: `Missing unit tests for ${mod.path}`,
        message: `${mod.symbols.filter((s) => s.exported).length} exported symbol(s) lack a matching *.test.ts suite.`,
        suggestion: `Create ${mod.path.replace(/\.(ts|tsx|js|jsx|mjs)$/i, '.test.$1')} using node:test and node:assert/strict.`,
        snippet: mod.symbols
          .filter((s) => s.exported)
          .slice(0, 3)
          .map((s) => s.name)
          .join(', '),
      });
    }
  }

  const severityOrder: Record<CodeDefect['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  defects.sort(
    (a, b) =>
      severityOrder[a.severity] - severityOrder[b.severity] ||
      a.path.localeCompare(b.path) ||
      a.line - b.line,
  );

  const criticalCount = defects.filter((d) => d.severity === 'critical').length;
  const warningCount = defects.filter((d) => d.severity === 'warning').length;
  const infoCount = defects.filter((d) => d.severity === 'info').length;

  const summary =
    defects.length === 0
      ? `Clean audit across ${files.length} file(s): 0 defects detected.`
      : `Found ${defects.length} finding(s): ${criticalCount} critical, ${warningCount} warning, ${infoCount} info.`;

  return {
    defects,
    features,
    criticalCount,
    warningCount,
    infoCount,
    untestedSourceCount,
    summary,
  };
}

/**
 * Generates an actionable repair prompt for Kova Code Agent from real defect/test findings.
 */
export function buildDefectFixPrompt(
  defects: CodeDefect[],
  verifyResult?: CodeVerifyResult | null,
): string {
  const sections: string[] = [];

  if (verifyResult && !verifyResult.ok) {
    const diagLines = verifyResult.diagnostics
      .slice(0, 8)
      .map((d) => `- ${d.path}:${d.line}:${d.column} — ${d.message}`)
      .join('\n');
    const errText = (verifyResult.stderr || verifyResult.stdout || verifyResult.summary).slice(0, 2000);
    sections.push(
      `Failing verification checks (exit ${verifyResult.exitCode}):\n${diagLines ? `${diagLines}\n` : ''}${errText}`,
    );
  }

  if (defects.length > 0) {
    const defectLines = defects
      .slice(0, 12)
      .map(
        (d) =>
          `- [${d.severity.toUpperCase()} / ${d.ruleId}] ${d.path}:${d.line}: ${d.title} — ${d.suggestion}`,
      )
      .join('\n');
    sections.push(`Static defect & security findings:\n${defectLines}`);
  }

  if (sections.length === 0) {
    return 'Audit the codebase for edge-case bugs, security issues, and missing tests, fix any issues found, and verify all tests pass.';
  }

  return `Fix all identified coding defects and failing checks below. Inspect the affected files first, apply clean surgical patches (and add/update node:test unit tests where needed), then run code_run_verify and code_audit_defects until zero errors remain:\n\n${sections.join('\n\n')}`;
}

export function buildFeatureTestPrompt(featureModule: CodeFeatureModule): string {
  const exported = featureModule.symbols
    .filter((s) => s.exported)
    .map((s) => `${s.kind} ${s.name} (L${s.line})`)
    .join(', ');
  const targetTestPath = featureModule.path.replace(/\.(ts|tsx|js|jsx|mjs)$/i, '.test.ts');
  return `Write comprehensive unit tests in "${targetTestPath}" using node:test and node:assert/strict covering "${featureModule.path}" (${exported || 'all module behaviors'}), including normal paths and edge cases. Run code_run_verify to confirm all tests pass.`;
}
