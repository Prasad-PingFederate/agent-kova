export type ApprovalMode = 'read_only' | 'ask_on_write' | 'allow_all';

export interface PolicyDecision {
  allowed: boolean;
  requiresConfirmation: boolean;
  reason?: string;
}

const READ_ONLY_TOOLS = new Set([
  'memory_recall',
  'safe_calculate',
  'sandbox_eval',
  'mcp_list_tools',
  'workspace_read_file',
  'verify_workspace',
]);

const WRITE_OR_EXTERNAL_TOOLS = new Set([
  'memory_save',
  'skill_create',
  'automation_create',
  'artifact_create',
  'spawn_subagent',
  'mcp_call',
  'workspace_write_file',
  'workspace_run_command',
]);

export function evaluateToolPolicy(
  toolName: string,
  mode: ApprovalMode = 'allow_all',
): PolicyDecision {
  if (mode === 'allow_all') {
    return { allowed: true, requiresConfirmation: false };
  }
  if (READ_ONLY_TOOLS.has(toolName)) {
    return { allowed: true, requiresConfirmation: false };
  }
  if (mode === 'read_only' && WRITE_OR_EXTERNAL_TOOLS.has(toolName)) {
    return {
      allowed: false,
      requiresConfirmation: false,
      reason: `Tool "${toolName}" is blocked under read_only policy.`,
    };
  }
  if (mode === 'ask_on_write' && WRITE_OR_EXTERNAL_TOOLS.has(toolName)) {
    return {
      allowed: true,
      requiresConfirmation: true,
      reason: `Tool "${toolName}" modifies state or calls external services.`,
    };
  }
  return { allowed: true, requiresConfirmation: false };
}

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{35}/g, // Google / Gemini API keys
  /sk-[0-9A-Za-z]{20,}/g, // OpenAI / Anthropic style keys
  /ghp_[0-9A-Za-z]{36}/g, // GitHub PAT
  /gho_[0-9A-Za-z]{36}/g, // GitHub OAuth
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
];

export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, '[REDACTED_SECRET]');
  }
  return output;
}

export function sanitizeExternalOutput(input: string): string {
  return redactSecrets(input)
    .replace(/<\/?(system|developer|assistant|user)>/gi, '')
    .slice(0, 16000);
}
