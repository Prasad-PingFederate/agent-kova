import { compactHistory, createBudgetState, recordTurnAndCheckLoop } from './compaction';
import { evaluateToolPolicy, redactSecrets } from './policy';
import { runSandboxedJs } from './sandbox';

export interface EvalCaseResult {
  name: string;
  passed: boolean;
  durationMs: number;
  details: string;
}

export interface EvalSuiteReport {
  passed: number;
  total: number;
  passRate: number;
  results: EvalCaseResult[];
}

export async function runHarnessEvalSuite(): Promise<EvalSuiteReport> {
  const results: EvalCaseResult[] = [];

  const cases: Array<{ name: string; fn: () => Promise<{ ok: boolean; details: string }> }> = [
    {
      name: 'sandbox_js_execution',
      fn: async () => {
        const res = runSandboxedJs('const x = [1,2,3].reduce((a,b)=>a+b, 0); x * 2;');
        return {
          ok: res.ok && res.result === '12',
          details: res.ok ? `result=${res.result}` : `error=${res.error}`,
        };
      },
    },
    {
      name: 'sandbox_timeout_protection',
      fn: async () => {
        const res = runSandboxedJs('while(true){}', 100);
        return {
          ok: !res.ok && Boolean(res.error),
          details: res.error ?? 'did not timeout',
        };
      },
    },
    {
      name: 'policy_read_only_blocks_writes',
      fn: async () => {
        const d = evaluateToolPolicy('workspace_write_file', 'read_only');
        const r = evaluateToolPolicy('memory_recall', 'read_only');
        return {
          ok: !d.allowed && r.allowed,
          details: `writeAllowed=${d.allowed}, readAllowed=${r.allowed}`,
        };
      },
    },
    {
      name: 'secret_redaction',
      fn: async () => {
        const out = redactSecrets('key=AIzaSyDummyKey1234567890123456789012345');
        return {
          ok: out.includes('[REDACTED_SECRET]') && !out.includes('AIzaSy'),
          details: out,
        };
      },
    },
    {
      name: 'loop_detection_aborts_after_3_identical_calls',
      fn: async () => {
        const b = createBudgetState(10, 50000);
        const c1 = recordTurnAndCheckLoop(b, 'memory_recall', { query: 'test' });
        const c2 = recordTurnAndCheckLoop(b, 'memory_recall', { query: 'test' });
        const c3 = recordTurnAndCheckLoop(b, 'memory_recall', { query: 'test' });
        return {
          ok: c1.ok && c2.ok && !c3.ok,
          details: c3.reason ?? 'no loop detected',
        };
      },
    },
    {
      name: 'history_compaction_triggers_over_limit',
      fn: async () => {
        const longHistory = Array.from({ length: 10 }, (_, i) => ({
          role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
          content: 'x'.repeat(2500),
        }));
        const res = compactHistory(longHistory, 5000, 2);
        return {
          ok: res.compacted && res.history.length === 3,
          details: `compacted=${res.compacted}, len=${res.history.length}`,
        };
      },
    },
  ];

  for (const c of cases) {
    const start = Date.now();
    try {
      const outcome = await c.fn();
      results.push({
        name: c.name,
        passed: outcome.ok,
        durationMs: Date.now() - start,
        details: outcome.details,
      });
    } catch (err) {
      results.push({
        name: c.name,
        passed: false,
        durationMs: Date.now() - start,
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const passed = results.filter((r) => r.passed).length;
  return {
    passed,
    total: results.length,
    passRate: results.length > 0 ? Math.round((passed / results.length) * 100) : 0,
    results,
  };
}
