export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface BudgetState {
  turnsUsed: number;
  maxTurns: number;
  estimatedCharsUsed: number;
  maxCharsBudget: number;
  recentToolSignatures: string[];
  abortedReason?: string;
}

export function createBudgetState(maxTurns = 12, maxCharsBudget = 120000): BudgetState {
  return {
    turnsUsed: 0,
    maxTurns,
    estimatedCharsUsed: 0,
    maxCharsBudget,
    recentToolSignatures: [],
  };
}

export function recordTurnAndCheckLoop(
  budget: BudgetState,
  toolName: string,
  args: Record<string, unknown>,
  charsDelta = 0,
): { ok: boolean; reason?: string } {
  budget.turnsUsed += 1;
  budget.estimatedCharsUsed += charsDelta;

  if (budget.turnsUsed > budget.maxTurns) {
    budget.abortedReason = `Turn budget exceeded (${budget.maxTurns} turns).`;
    return { ok: false, reason: budget.abortedReason };
  }

  if (budget.estimatedCharsUsed > budget.maxCharsBudget) {
    budget.abortedReason = `Context character budget exceeded (${budget.maxCharsBudget} chars).`;
    return { ok: false, reason: budget.abortedReason };
  }

  const signature = `${toolName}:${JSON.stringify(args)}`;
  budget.recentToolSignatures.push(signature);
  if (budget.recentToolSignatures.length > 6) {
    budget.recentToolSignatures.shift();
  }

  // Detect 3 identical consecutive tool calls
  const len = budget.recentToolSignatures.length;
  if (
    len >= 3 &&
    budget.recentToolSignatures[len - 1] === budget.recentToolSignatures[len - 2] &&
    budget.recentToolSignatures[len - 2] === budget.recentToolSignatures[len - 3]
  ) {
    budget.abortedReason = `Loop detected: "${toolName}" called 3 times in a row with identical arguments.`;
    return { ok: false, reason: budget.abortedReason };
  }

  return { ok: true };
}

/**
 * Compacts conversation history when total character length exceeds maxChars,
 * preserving the most recent turns verbatim and summarizing older turns.
 */
export function compactHistory(
  history: HistoryMessage[],
  maxChars = 16000,
  keepRecent = 4,
): { history: HistoryMessage[]; compacted: boolean } {
  const totalChars = history.reduce((sum, m) => sum + m.content.length, 0);
  if (totalChars <= maxChars || history.length <= keepRecent) {
    return { history, compacted: false };
  }

  const older = history.slice(0, history.length - keepRecent);
  const recent = history.slice(history.length - keepRecent);

  const summaryLines = older.map((m) => {
    const snippet = m.content.replace(/\s+/g, ' ').slice(0, 180);
    return `- [${m.role}]: ${snippet}${m.content.length > 180 ? '...' : ''}`;
  });

  const compactedSummary: HistoryMessage = {
    role: 'assistant',
    content: `[Compacted earlier context (${older.length} messages)]\n${summaryLines.join('\n')}`,
  };

  return {
    history: [compactedSummary, ...recent],
    compacted: true,
  };
}
