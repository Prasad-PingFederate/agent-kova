import type { SkillCategory } from './types';

export interface StarterSkillTemplate {
  name: string;
  slug: string;
  description: string;
  category: SkillCategory;
  triggers: string[];
  instructions: string;
}

export const HERMES_STARTER_SKILLS: StarterSkillTemplate[] = [
  {
    name: 'Harness² Self-Improver',
    slug: 'harness2-self-improver',
    description:
      'Runs contrastive Propose-Probe-Compose diagnostics and evolves weak Skill SOPs or Memory rules into crisp, testable procedures.',
    category: 'strategy',
    triggers: ['evolve skill', 'improve prompt', 'harness', 'self-improve', 'postmortem'],
    instructions: `When activated:
1. Audit recent execution errors, sub-optimal outputs, or user feedback across Memory Vault and past sessions (session_search).
2. Identify whether the bottleneck belongs in a Skill SOP (skill_update / skill_create) or a durable Memory rule (memory_store).
3. Contrast at least two alternative workflow designs (e.g., strict checklist vs. delegate_task decomposition) before committing changes.
4. Evolve the target Skill or Memory with measurable guardrails and summarize the diff.`,
  },
  {
    name: 'Subagent Swarm Synthesizer',
    slug: 'subagent-swarm-synthesizer',
    description:
      'Decomposes multi-faceted research or audits across isolated delegate_task child agents without bloating main-thread token usage.',
    category: 'research',
    triggers: ['parallel research', 'delegate', 'deep audit', 'multi-angle', 'swarm'],
    instructions: `When activated:
1. Partition the mission into 2–3 non-overlapping sub-questions (e.g., technical constraints, competitive benchmarks, cost/risk tradeoffs).
2. Spawn isolated child subagents via delegate_task with depth="LOW" (or "MEDIUM" for complex code/math).
3. Cross-check numerical metrics with sandbox_compute.
4. Synthesize findings into one cohesive Artifact Studio deliverable without repeating raw subagent transcripts.`,
  },
  {
    name: 'PR Security & Performance Reviewer',
    slug: 'pr-security-performance-reviewer',
    description:
      'Audits React, TypeScript, Express, and Firestore rules against auth boundaries, injection risks, and N+1 bottlenecks.',
    category: 'engineering',
    triggers: ['security', 'review pr', 'threat model', 'audit code', 'vulnerability'],
    instructions: `When activated:
1. Verify server-side auth checks, input schema bounds, and API key isolation (never expose secrets in client bundles).
2. Inspect for XSS / unsafe HTML injection, unparameterized SQL/queries, and SSRF or open-redirect risks.
3. Flag unnecessary re-renders, unbounded token/payload buffers, or blocking loops.
4. Deliver a prioritized severity table via artifact_write (Critical / High / Medium / Low) with exact code fixes.`,
  },
  {
    name: 'Token Cost Optimizer',
    slug: 'token-cost-optimizer',
    description:
      'Profiles agent workflows, vision frame budgets, and prompt context bloat to slash inference spend without losing accuracy.',
    category: 'operations',
    triggers: ['reduce tokens', 'token cost', 'optimize spend', 'eco mode', 'budget audit'],
    instructions: `When activated:
1. Inspect prompt history lengths, skill bloat, vision frame frequency, and thinking levels.
2. Replace heavy LLM classification/routing calls with zero-output-token gemini-decision-1 gates.
3. Enforce progressive skill disclosure (compact catalog + skill_load on demand) and isolated delegate_task subagents.
4. Quantify exact baseline vs. optimized token costs using sandbox_compute and publish a breakdown table via artifact_write.`,
  },
  {
    name: 'STEM, Physics & World-Critical Solver',
    slug: 'stem-physics-world-solver',
    description:
      'Applies first-principles derivations, dimensional analysis, limiting-case verification, and deterministic stem_solve / sandbox_compute numerical checks.',
    category: 'research',
    triggers: [
      'physics',
      'math',
      'calculus',
      'equation',
      'integral',
      'quantum',
      'orbital',
      'thermodynamics',
      'derive',
      'world problem',
    ],
    instructions: `When activated:
1. Define all physical quantities, SI units, boundary conditions, and conservation invariants before computing.
2. Perform dimensional analysis on every symbolic formula prior to numerical substitution.
3. Execute ALL numerical evaluations, scientific-notation physics constants, roots, definite integrals, derivatives, and linear systems via sandbox_compute or stem_solve in minimal tool calls.
4. Verify at least one limiting case (e.g. v << c, small angle, t -> 0 or infinity) and one order-of-magnitude sanity check before stating the final result.`,
  },
];

