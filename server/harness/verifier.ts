import { workspaceRunCommand } from './workspaceTools';

export interface VerificationResult {
  passed: boolean;
  checks: Array<{
    name: string;
    command: string;
    passed: boolean;
    output: string;
  }>;
}

export async function runVerificationSuite(
  commands: Array<{ name: string; command: string }> = [
    { name: 'TypeScript', command: 'npm run lint' },
  ],
): Promise<VerificationResult> {
  const checks: VerificationResult['checks'] = [];
  let allPassed = true;

  for (const item of commands) {
    const res = await workspaceRunCommand(item.command, 30000);
    if (!res.ok) allPassed = false;
    checks.push({
      name: item.name,
      command: item.command,
      passed: res.ok,
      output: (res.stdout || res.stderr || '').slice(0, 2000),
    });
  }

  return { passed: allPassed, checks };
}
