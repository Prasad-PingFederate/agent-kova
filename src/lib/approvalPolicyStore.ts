import { DEFAULT_APPROVAL_POLICY } from './agentGuardrails.ts';
import type {
  ActionApprovalCategory,
  AgentMessage,
  AgentSession,
  ApprovalAuditEntry,
  ApprovalPolicyConfig,
  ApprovalResolutionStatus,
  PendingApprovalAction,
} from './types.ts';

const POLICY_KEY = 'kova_approval_policy_v1';
const AUDIT_KEY = 'kova_approval_audit_v1';
const RESOLVED_KEY = 'kova_approval_resolved_v1';

const VALID_CATEGORIES = new Set<ActionApprovalCategory>([
  'external_send',
  'delete_data',
  'share_publish',
  'settings_change',
  'schedule_automation',
  'workspace_mutation',
  'read_only',
]);

export function sanitizeApprovalPolicy(raw: unknown): ApprovalPolicyConfig {
  const base = DEFAULT_APPROVAL_POLICY();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const askBefore = obj.askBefore === 'every_change' ? 'every_change' : 'risky_changes';

  const blockedCategories = Array.isArray(obj.blockedCategories)
    ? Array.from(
        new Set(
          obj.blockedCategories.filter(
            (c): c is ActionApprovalCategory =>
              typeof c === 'string' && VALID_CATEGORIES.has(c as ActionApprovalCategory),
          ),
        ),
      )
    : [];

  const alwaysAllowedTools = Array.isArray(obj.alwaysAllowedTools)
    ? Array.from(
        new Set(
          obj.alwaysAllowedTools
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 180)),
        ),
      ).slice(0, 50)
    : [];

  const conversationAllowedTools: Record<string, string[]> = {};
  if (obj.conversationAllowedTools && typeof obj.conversationAllowedTools === 'object') {
    for (const [sid, list] of Object.entries(
      obj.conversationAllowedTools as Record<string, unknown>,
    ).slice(0, 40)) {
      if (typeof sid !== 'string' || !sid.trim() || !Array.isArray(list)) continue;
      const clean = Array.from(
        new Set(
          list
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 180)),
        ),
      ).slice(0, 30);
      if (clean.length > 0) conversationAllowedTools[sid.trim().slice(0, 128)] = clean;
    }
  }

  return {
    askBefore,
    blockedCategories,
    alwaysAllowedTools,
    conversationAllowedTools,
  };
}

export function loadApprovalPolicy(): ApprovalPolicyConfig {
  if (typeof window === 'undefined') return DEFAULT_APPROVAL_POLICY();
  try {
    const raw = window.localStorage.getItem(POLICY_KEY);
    if (!raw) return DEFAULT_APPROVAL_POLICY();
    return sanitizeApprovalPolicy(JSON.parse(raw));
  } catch {
    return DEFAULT_APPROVAL_POLICY();
  }
}

export function saveApprovalPolicy(policy: ApprovalPolicyConfig): ApprovalPolicyConfig {
  const clean = sanitizeApprovalPolicy(policy);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(POLICY_KEY, JSON.stringify(clean));
    } catch {
      // Ignore storage quota errors
    }
  }
  return clean;
}

export function loadApprovalAuditLog(): ApprovalAuditEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(AUDIT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ApprovalAuditEntry[]).slice(0, 100) : [];
  } catch {
    return [];
  }
}

export function appendApprovalAuditEntry(entry: ApprovalAuditEntry): ApprovalAuditEntry[] {
  const prev = loadApprovalAuditLog();
  const next = [entry, ...prev].slice(0, 100);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUDIT_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function loadResolvedApprovals(): Record<string, ApprovalResolutionStatus> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(RESOLVED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, ApprovalResolutionStatus>)
      : {};
  } catch {
    return {};
  }
}

export function saveResolvedApprovals(
  resolved: Record<string, ApprovalResolutionStatus>,
): Record<string, ApprovalResolutionStatus> {
  if (typeof window !== 'undefined') {
    try {
      const entries = Object.entries(resolved).slice(-200);
      window.localStorage.setItem(RESOLVED_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore storage quota errors
    }
  }
  return resolved;
}

export interface NeedsYouApprovalItem {
  key: string;
  sessionId: string;
  sessionTitle: string;
  messageId: string;
  promptToResume: string;
  pending: PendingApprovalAction;
}

/**
 * Collects every unresolved pending approval card across all workspace conversations
 * for the global "Needs You" inbox, ordered newest session/message first.
 */
export function collectPendingNeedsYouItems(params: {
  sessions: AgentSession[];
  messagesBySession: Record<string, AgentMessage[]>;
  resolvedApprovals: Record<string, ApprovalResolutionStatus>;
}): NeedsYouApprovalItem[] {
  const sessionById = new Map(params.sessions.map((s) => [s.id, s]));
  const items: NeedsYouApprovalItem[] = [];

  for (const [sessionId, msgs] of Object.entries(params.messagesBySession)) {
    const sess = sessionById.get(sessionId);
    const sessionTitle = sess?.title ?? 'Workspace Conversation';
    for (let i = 0; i < msgs.length; i++) {
      const msg = msgs[i];
      if (!msg?.pendingApprovals || msg.pendingApprovals.length === 0) continue;
      let promptToResume = '';
      for (let j = i - 1; j >= 0; j--) {
        if (msgs[j]?.role === 'user' && msgs[j].content.trim()) {
          promptToResume = msgs[j].content;
          break;
        }
      }
      for (const pending of msg.pendingApprovals) {
        const compositeKey = `${sessionId}::${pending.id}`;
        if (params.resolvedApprovals[compositeKey] || params.resolvedApprovals[pending.id]) {
          continue;
        }
        items.push({
          key: compositeKey,
          sessionId,
          sessionTitle,
          messageId: msg.id,
          promptToResume,
          pending,
        });
      }
    }
  }

  return items.reverse();
}
