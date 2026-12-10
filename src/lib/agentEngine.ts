import type {
  AgentArtifact,
  AgentSession,
  AgentSkill,
  AgentSoul,
  AutomationCadence,
  AutomationJob,
  MemoryCategory,
  MemoryItem,
  SkillCategory,
} from './types';

// Blueprint constraints synchronized verbatim with firebase-blueprint.json & firestore.rules
export const BLUEPRINT_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_-]{1,128}$/,
  SLUG_REGEX: /^[a-z0-9-]{1,80}$/,
  SOUL_NAME_MAX: 60,
  SOUL_ROLE_MAX: 120,
  SOUL_MD_MAX: 12000,
  SESSION_TITLE_MAX: 140,
  SESSION_SUMMARY_MAX: 400,
  MESSAGE_CONTENT_MAX: 32000,
  MEMORY_TITLE_MAX: 120,
  MEMORY_CONTENT_MAX: 4000,
  MEMORY_TAGS_MAX: 8,
  MEMORY_TAG_LEN_MAX: 40,
  SKILL_NAME_MAX: 100,
  SKILL_SLUG_MAX: 80,
  SKILL_DESC_MAX: 300,
  SKILL_INSTRUCTIONS_MAX: 10000,
  SKILL_TRIGGERS_MAX: 8,
  SKILL_TRIGGER_LEN_MAX: 60,
  AUTOMATION_NAME_MAX: 120,
  AUTOMATION_PROMPT_MAX: 4000,
  AUTOMATION_SCHEDULE_MAX: 80,
  AUTOMATION_SUMMARY_MAX: 1000,
  ARTIFACT_TITLE_MAX: 140,
  ARTIFACT_LANG_MAX: 40,
  ARTIFACT_CONTENT_MAX: 64000,
} as const;

export const VALID_MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'preference',
  'fact',
  'procedure',
  'project',
];

export const VALID_SKILL_CATEGORIES: readonly SkillCategory[] = [
  'research',
  'engineering',
  'strategy',
  'operations',
  'custom',
];

export const VALID_CADENCES: readonly AutomationCadence[] = [
  'hourly',
  'daily',
  'weekly',
  'manual',
];

export function isValidEntityId(id: string): boolean {
  return BLUEPRINT_LIMITS.ID_REGEX.test(id);
}

export function generateEntityId(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'item';
  const rand = Math.random().toString(36).slice(2, 10);
  const stamp = Date.now().toString(36);
  return `${safePrefix}_${stamp}_${rand}`;
}

export function slugifySkillName(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.SKILL_SLUG_MAX);
  return slug || 'custom-skill';
}

export function sanitizeExternalUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

export interface ScoredMemory {
  memory: MemoryItem;
  score: number;
}

/**
 * Ranks memories by lexical overlap, tag match, category priority, and prior usage frequency.
 */
export function rankRelevantMemories(
  memories: MemoryItem[],
  query: string,
  categoryFilter?: MemoryCategory,
  maxResults = 6,
): ScoredMemory[] {
  const terms = tokenizeQuery(query);
  const candidates = categoryFilter
    ? memories.filter((m) => m.category === categoryFilter)
    : memories;

  const scored: ScoredMemory[] = candidates.map((memory) => {
    const titleLower = memory.title.toLowerCase();
    const contentLower = memory.content.toLowerCase();
    const tagsLower = memory.tags.map((t) => t.toLowerCase());

    let score = 0;

    if (terms.length === 0) {
      // Base salience when no specific query terms are provided
      score = (memory.category === 'preference' ? 4 : 2) + Math.min(memory.useCount * 0.25, 3);
    } else {
      for (const term of terms) {
        if (titleLower.includes(term)) score += 4;
        if (tagsLower.some((t) => t.includes(term))) score += 3.5;
        if (contentLower.includes(term)) score += 2;
      }
      // Subtle preference boost so user preferences always surface when relevant
      if (memory.category === 'preference' && score > 0) score += 1.5;
      score += Math.min(memory.useCount * 0.1, 1.5);
    }

    return { memory, score };
  });

  return scored
    .filter((item) => terms.length === 0 || item.score > 1.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults);
}

/**
 * Selects enabled skills that match the prompt's trigger keywords, or falls back to core enabled skills.
 */
export function selectActiveSkills(skills: AgentSkill[], prompt: string): AgentSkill[] {
  const enabled = skills.filter((s) => s.enabled);
  const promptLower = prompt.toLowerCase();
  const promptTerms = tokenizeQuery(prompt);

  const matched = enabled.filter((skill) => {
    const triggerMatch = skill.triggers.some((t) => promptLower.includes(t.toLowerCase()));
    const slugMatch = promptLower.includes(skill.slug.toLowerCase());
    const nameOverlap = tokenizeQuery(skill.name).some((w) => promptTerms.includes(w));
    return triggerMatch || slugMatch || nameOverlap;
  });

  if (matched.length > 0) {
    return matched.slice(0, 4);
  }
  return enabled.slice(0, 3);
}

/**
 * Compiles Kova's runtime system instruction from SOUL.md, autonomy settings, active skills, and top memories.
 */
export function compileSystemInstruction(params: {
  soul: AgentSoul;
  memories: MemoryItem[];
  skills: AgentSkill[];
  prompt: string;
}): string {
  const { soul, memories, skills, prompt } = params;
  const relevantMemories = rankRelevantMemories(memories, prompt, undefined, 6);
  const matchedSkills = selectActiveSkills(skills, prompt);

  const sections: string[] = [
    `# Identity: ${soul.agentName} (${soul.roleTitle})`,
    soul.soulMarkdown.trim(),
    '',
    '# Operating Policy',
    `- Autonomy Mode: ${soul.autonomyMode}.`,
    `- Auto-save durable memories: ${soul.autoSaveMemories ? 'Enabled — call memory_store when the user shares lasting preferences, decisions, architecture choices, or reusable procedures.' : 'Disabled — only store memories when explicitly asked.'}`,
    '- Whenever the user requests a deliverable (architecture document, code file, benchmark comparison table, implementation plan, or executive brief), call `artifact_write` to produce a clean, standalone deliverable in the Artifact Studio AND summarize the key takeaways in your message.',
    '- Whenever precise calculations, percentages, budgets, or statistical comparisons are needed, call `sandbox_compute` rather than estimating mentally.',
    '- Whenever the user asks to automate or schedule a recurring check/brief, call `schedule_create`.',
    '- Whenever the user asks to build or codify a reusable agent capability or SOP, call `skill_create`.',
    '- Be direct, structured, concrete, and concise. Avoid filler, empty hype, or generic disclaimers.',
  ];

  if (matchedSkills.length > 0) {
    sections.push('', '# Active Modular Skills');
    for (const skill of matchedSkills) {
      sections.push(`## Skill: ${skill.name} (${skill.slug})`, skill.instructions.trim());
    }
  }

  if (relevantMemories.length > 0) {
    sections.push('', '# Recalled Long-Term Memory Vault');
    for (const { memory } of relevantMemories) {
      sections.push(
        `- [${memory.category}] ${memory.title}: ${memory.content} (tags: ${memory.tags.join(', ')})`,
      );
    }
  }

  return sections.join('\n');
}

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export function validateMemoryInput(input: {
  title: string;
  content: string;
  category: MemoryCategory;
  tags: string[];
}): ValidationResult<{ title: string; content: string; category: MemoryCategory; tags: string[] }> {
  const title = input.title.trim();
  const content = input.content.trim();
  const category = input.category;
  const tags = input.tags
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.MEMORY_TAG_LEN_MAX))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.MEMORY_TAGS_MAX);

  if (!title) return { ok: false, error: 'Memory title is required.' };
  if (title.length > BLUEPRINT_LIMITS.MEMORY_TITLE_MAX) {
    return { ok: false, error: `Title must be at most ${BLUEPRINT_LIMITS.MEMORY_TITLE_MAX} characters.` };
  }
  if (!content) return { ok: false, error: 'Memory content is required.' };
  if (content.length > BLUEPRINT_LIMITS.MEMORY_CONTENT_MAX) {
    return { ok: false, error: `Content must be at most ${BLUEPRINT_LIMITS.MEMORY_CONTENT_MAX} characters.` };
  }
  if (!VALID_MEMORY_CATEGORIES.includes(category)) {
    return { ok: false, error: 'Invalid memory category.' };
  }

  return { ok: true, data: { title, content, category, tags } };
}

export function validateSkillInput(input: {
  name: string;
  description: string;
  instructions: string;
  category: SkillCategory;
  triggers: string[];
}): ValidationResult<{
  name: string;
  slug: string;
  description: string;
  instructions: string;
  category: SkillCategory;
  triggers: string[];
}> {
  const name = input.name.trim();
  const description = input.description.trim();
  const instructions = input.instructions.trim();
  const slug = slugifySkillName(name);
  const triggers = input.triggers
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.SKILL_TRIGGER_LEN_MAX))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.SKILL_TRIGGERS_MAX);

  if (!name) return { ok: false, error: 'Skill name is required.' };
  if (name.length > BLUEPRINT_LIMITS.SKILL_NAME_MAX) {
    return { ok: false, error: `Skill name must be at most ${BLUEPRINT_LIMITS.SKILL_NAME_MAX} characters.` };
  }
  if (!description) return { ok: false, error: 'Skill description is required.' };
  if (description.length > BLUEPRINT_LIMITS.SKILL_DESC_MAX) {
    return { ok: false, error: `Description must be at most ${BLUEPRINT_LIMITS.SKILL_DESC_MAX} characters.` };
  }
  if (!instructions) return { ok: false, error: 'Skill instructions are required.' };
  if (instructions.length > BLUEPRINT_LIMITS.SKILL_INSTRUCTIONS_MAX) {
    return { ok: false, error: `Instructions must be at most ${BLUEPRINT_LIMITS.SKILL_INSTRUCTIONS_MAX} characters.` };
  }
  if (!VALID_SKILL_CATEGORIES.includes(input.category)) {
    return { ok: false, error: 'Invalid skill category.' };
  }

  return {
    ok: true,
    data: { name, slug, description, instructions, category: input.category, triggers },
  };
}

export function validateAutomationInput(input: {
  name: string;
  prompt: string;
  cadence: AutomationCadence;
  scheduleLabel: string;
}): ValidationResult<{
  name: string;
  prompt: string;
  cadence: AutomationCadence;
  scheduleLabel: string;
}> {
  const name = input.name.trim();
  const prompt = input.prompt.trim();
  const scheduleLabel = input.scheduleLabel.trim() || defaultScheduleLabel(input.cadence);

  if (!name) return { ok: false, error: 'Automation name is required.' };
  if (name.length > BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX) {
    return { ok: false, error: `Name must be at most ${BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX} characters.` };
  }
  if (!prompt) return { ok: false, error: 'Mission prompt is required.' };
  if (prompt.length > BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX) {
    return { ok: false, error: `Prompt must be at most ${BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX} characters.` };
  }
  if (!VALID_CADENCES.includes(input.cadence)) {
    return { ok: false, error: 'Invalid automation cadence.' };
  }

  return { ok: true, data: { name, prompt, cadence: input.cadence, scheduleLabel } };
}

export function defaultScheduleLabel(cadence: AutomationCadence): string {
  switch (cadence) {
    case 'hourly':
      return 'Every 60 minutes';
    case 'daily':
      return 'Daily at 08:00 local';
    case 'weekly':
      return 'Mondays at 09:00 local';
    case 'manual':
      return 'On-demand execution';
  }
}

export function buildWorkspaceExportBundle(payload: {
  soul: AgentSoul;
  memories: MemoryItem[];
  skills: AgentSkill[];
  automations: AutomationJob[];
  sessions: AgentSession[];
  artifacts: AgentArtifact[];
}): string {
  return JSON.stringify(
    {
      schema: 'kova-workspace/1.0',
      exportedAt: new Date().toISOString(),
      soul: payload.soul,
      memories: payload.memories,
      skills: payload.skills,
      automations: payload.automations,
      sessions: payload.sessions,
      artifacts: payload.artifacts,
    },
    null,
    2,
  );
}

export function formatRelativeDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Recently';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function formatAgentApiError(rawError: unknown): { status: number; message: string } {
  const raw = rawError instanceof Error ? rawError.message : String(rawError ?? 'Unknown error');

  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('"code":429') || raw.includes('quota')) {
    return {
      status: 429,
      message:
        'Gemini API quota limit reached for the current key. Wait a moment and retry, or select a billing-enabled API key in Settings > Secrets.',
    };
  }

  if (
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('GEMINI_API_KEY is not configured')
  ) {
    return {
      status: 401,
      message:
        'Gemini API key is missing or unauthorized. Check your API key in Settings > Secrets and try again.',
    };
  }

  if (raw.includes('NOT_FOUND') || raw.includes('"code":404')) {
    return {
      status: 404,
      message: 'The configured Gemini model endpoint could not be reached. Please retry shortly.',
    };
  }

  // Attempt to extract clean message from JSON-wrapped SDK errors
  try {
    const start = raw.indexOf('{');
    if (start !== -1) {
      const parsed = JSON.parse(raw.slice(start)) as { error?: { message?: string } };
      if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
        return { status: 500, message: parsed.error.message.trim().slice(0, 280) };
      }
    }
  } catch {
    // Fallback to raw message
  }

  return { status: 500, message: raw.slice(0, 280) };
}
