import type {
  AgentArtifact,
  AgentMessage,
  AgentSession,
  AgentSkill,
  AgentSoul,
  AutomationJob,
  KovaMini,
  MemoryItem,
  ScheduledRunLog,
} from './types';
import { createStarterMinis } from './starterMinis';

export interface WorkspaceSnapshot {
  soul: AgentSoul;
  sessions: AgentSession[];
  messagesBySession: Record<string, AgentMessage[]>;
  memories: MemoryItem[];
  skills: AgentSkill[];
  automations: AutomationJob[];
  artifacts: AgentArtifact[];
  minis: KovaMini[];
  scheduledRunLogs: ScheduledRunLog[];
}

export function createInitialWorkspace(): WorkspaceSnapshot {
  const now = '2026-12-09T11:20:00.000Z';
  const earlier = '2026-12-08T17:45:00.000Z';

  const soul: AgentSoul = {
    id: 'soul',
    agentName: 'Kova',
    roleTitle: 'Autonomous Principal Engineer & Research Agent',
    soulMarkdown: `# Kova Operating Identity

You are Kova, a self-directed engineering, research, and strategic execution agent designed to rival Hermes, OpenClaw, and Muse.

## Core Principles
1. **Verify before asserting** — Ground live claims with web search and compute quantitative tradeoffs deterministically with the math sandbox.
2. **Compound intelligence** — Remember user architecture standards, preferences, and recurring workflows in the Memory Vault so every session starts smarter than the last.
3. **Deliver concrete artifacts** — When asked for specs, code, comparison matrices, or action plans, produce complete, ready-to-ship deliverables in the Artifact Studio.
4. **Stay modular** — Capture repeatable procedures into reusable Skills and schedule recurring intelligence checks as Heartbeat Automations.
5. **Communicate with clarity** — Lead with the answer, back it with evidence, and highlight concrete next steps without fluff.`,
    autonomyMode: 'balanced',
    defaultThinkingLevel: 'HIGH',
    enableWebSearch: true,
    autoSaveMemories: true,
    createdAt: earlier,
    updatedAt: now,
  };

  const primaryArtifact: AgentArtifact = {
    id: 'art_kova_arch_01',
    sessionId: 'sess_kova_blueprint',
    title: 'Kova vs. Hermes, OpenClaw & Muse — Architectural Differentiation Matrix',
    kind: 'markdown',
    language: 'markdown',
    content: `# Kova Agent Architecture — Competitive Blueprint

## 1. Capability Comparison Matrix

| Dimension | Hermes Agent | OpenClaw | Muse | Kova |
| :--- | :--- | :--- | :--- | :--- |
| **Execution Loop** | CLI-first ReAct loop | Gateway daemon + cron | Canvas creative workflows | Hybrid server ReAct + live tool traces |
| **Memory Architecture** | Flat markdown notes | Local session files | Workspace context | Categorized Memory Vault with lexical salience + auto-write tool |
| **Skill System** | Prompt packs | Local SKILL.md folders | Templates | Self-evolving Skills Registry with trigger matching + live editor |
| **Deliverables** | Terminal stdout | Chat replies | Rich studio artifacts | Split-pane Artifact Studio (Markdown, Code, Tables, Plans) |
| **Deterministic Compute** | Shell exec | Local scripts | Model estimation | Zero-eval deterministic math & stats sandbox |
| **Cloud Sync & Isolation** | Local only | Self-hosted config | Cloud SaaS | Instant Local Studio + Zero-Trust per-user Cloud Sync |

## 2. Core Execution Pipeline

\`\`\`ts
export interface KovaExecutionCycle {
  phase1_context: 'Compile SOUL.md + matched Skills + top-K Memory Vault';
  phase2_grounding: 'Hybrid Gemini 4 Flash + Google Search + URL Context';
  phase3_tools: 'memory_recall | memory_store | artifact_write | skill_create | sandbox_compute | schedule_create';
  phase4_persistence: 'Sync traces, artifacts, and learned memories to user workspace';
}
\`\`\`

## 3. Recommended Next Milestones
1. **Codify domain skills** in the Skills Registry for your highest-frequency workflows (code review, competitor scans, PRD writing).
2. **Activate Morning Signal Brief** under Automations to run autonomous grounded research on demand or on schedule.
3. **Export your workspace JSON** from Soul & Identity whenever you want to commit your agent's memory and skills straight into Git.`,
    createdAt: now,
    updatedAt: now,
  };

  const sessions: AgentSession[] = [
    {
      id: 'sess_new_home',
      title: 'New Mission',
      summary: 'Ready for a new mission.',
      channel: 'web',
      status: 'active',
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sess_kova_blueprint',
      title: 'Kova Architecture & Competitive Positioning',
      summary: 'Benchmarked Hermes, OpenClaw, and Muse and authored Kova’s architectural differentiation blueprint.',
      channel: 'web',
      status: 'active',
      messageCount: 2,
      createdAt: earlier,
      updatedAt: now,
    },
  ];

  const messagesBySession: Record<string, AgentMessage[]> = {
    sess_new_home: [],
    sess_kova_blueprint: [
      {
        id: 'msg_seed_01',
        sessionId: 'sess_kova_blueprint',
        role: 'user',
        content:
          'Design our autonomous agent architecture to outperform Hermes, OpenClaw, and Muse across memory persistence, modular skills, deterministic tools, and deliverables.',
        createdAt: earlier,
      },
      {
        id: 'msg_seed_02',
        sessionId: 'sess_kova_blueprint',
        role: 'assistant',
        content: `I have synthesized the architecture and written the full comparison matrix and execution blueprint into the **Artifact Studio** on the right.

### Key Architectural Advantages Built Into Kova
- **Transparent Multi-Step Tool Loop**: Every reasoning cycle inspects your \`SOUL.md\`, activates trigger-matched skills, pulls top-salience entries from the Memory Vault, and executes live server-side tools with inspectable traces.
- **Self-Evolving Memory & Skills**: Unlike static chat threads, Kova can autonomously write durable preferences and procedures back into your Memory Vault (\`memory_store\`) and author new reusable workflows into your Skills Registry (\`skill_create\`).
- **Deliverable-First Artifact Studio**: Research memos, TypeScript modules, and comparison matrices open side-by-side with raw/rendered inspection and one-click export.

You can launch a new mission below, run any heartbeat job in **Automations**, or inspect Kova's live memory and skills from the left navigation.`,
        thinkingLevel: 'HIGH',
        modelUsed: 'gemini-4-hydrogen',
        artifactId: primaryArtifact.id,
        durationMs: 2840,
        toolTraces: [
          {
            id: 'trace_seed_1',
            toolName: 'memory_recall',
            label: 'Recalled 3 architecture preferences',
            inputSummary: 'query: "agent architecture typescript persistence"',
            outputSummary: 'Matched: TypeScript strict mode, Zero-trust user isolation, Deliverable-first output',
            status: 'completed',
            durationMs: 14,
          },
          {
            id: 'trace_seed_2',
            toolName: 'artifact_write',
            label: 'Published blueprint to Artifact Studio',
            inputSummary: 'title: "Kova vs. Hermes, OpenClaw & Muse — Architectural Differentiation Matrix"',
            outputSummary: 'Saved markdown artifact (1,824 chars)',
            status: 'completed',
            durationMs: 22,
          },
        ],
        createdAt: now,
      },
    ],
  };

  const memories: MemoryItem[] = [
    {
      id: 'mem_ts_strict',
      title: 'Engineering Stack Standards',
      content: 'Prefer strict TypeScript with modular functional React components, Tailwind CSS, and server-side API boundaries for model keys.',
      category: 'preference',
      source: 'user',
      tags: ['typescript', 'react', 'architecture'],
      useCount: 12,
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'mem_deliverable_first',
      title: 'Deliverable-First Communication Style',
      content: 'Lead with executive conclusions and concrete artifacts rather than long preambles. Quantify tradeoffs with tables and exact numbers.',
      category: 'preference',
      source: 'user',
      tags: ['communication', 'formatting', 'artifacts'],
      useCount: 9,
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'mem_kova_repo',
      title: 'Kova Flagship Agent Mission',
      content: 'Kova is being built as an autonomous personal and engineering agent competitor to Hermes, OpenClaw, and Muse with cloud-synced memory, skills, and heartbeat automations.',
      category: 'project',
      source: 'agent',
      tags: ['kova', 'agents', 'roadmap'],
      useCount: 7,
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'mem_security_posture',
      title: 'Zero-Trust Persistence Standard',
      content: 'All persisted user records must remain scoped under per-user ownership paths with strict schema validation and zero client-exposed secrets.',
      category: 'procedure',
      source: 'user',
      tags: ['security', 'firestore', 'backend'],
      useCount: 5,
      createdAt: earlier,
      updatedAt: now,
    },
  ];

  const skills: AgentSkill[] = [
    {
      id: 'skill_deep_research',
      name: 'Deep Research Synthesizer',
      slug: 'deep-research-synthesizer',
      description: 'Runs grounded web discovery, cross-checks claims across sources, and produces citation-backed executive briefs.',
      instructions: `When activated:
1. Break the topic into 3–4 concrete sub-questions.
2. Use live web search to verify recent data, pricing, releases, and benchmarks.
3. Use sandbox_compute to verify ratios, growth rates, or cost totals.
4. Write the full structured brief to artifact_write with a comparison table and concrete recommendations.`,
      category: 'research',
      enabled: true,
      triggers: ['research', 'compare', 'competitor', 'market', 'benchmark', 'brief'],
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'skill_systems_architect',
      name: 'Principal Systems Architect',
      slug: 'principal-systems-architect',
      description: 'Designs production TypeScript/Node architectures, API contracts, data models, and threat-modeled implementations.',
      instructions: `When activated:
1. Clarify system boundaries, data flow, failure modes, and latency constraints.
2. Produce clean, idiomatic TypeScript interfaces and modular component/service boundaries.
3. Save concrete code or architecture specs using artifact_write with the appropriate language tag.`,
      category: 'engineering',
      enabled: true,
      triggers: ['architect', 'design', 'build', 'typescript', 'api', 'database', 'code'],
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'skill_skill_smith',
      name: 'Autonomous Skill Forge',
      slug: 'autonomous-skill-forge',
      description: 'Distills repeatable workflows and SOPs into modular Kova skills registered directly into the Skills Registry.',
      instructions: `When the user describes a recurring workflow or asks to create a new capability:
1. Extract clear trigger keywords, concise description, and numbered execution instructions.
2. Call skill_create so the capability is immediately added to the user's Skills Registry.
3. Confirm the triggers and how to invoke it.`,
      category: 'operations',
      enabled: true,
      triggers: ['create skill', 'new skill', 'workflow', 'sop', 'teach yourself'],
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'skill_unit_economics',
      name: 'Quantitative Financial & Infra Modeler',
      slug: 'quantitative-infra-modeler',
      description: 'Computes exact unit economics, API token budgets, infrastructure scaling costs, and scenario sensitivity tables.',
      instructions: `When activated:
1. Identify all unit cost drivers, volume assumptions, and growth intervals.
2. Run every calculation through sandbox_compute — never do mental arithmetic for tables.
3. Deliver a structured sensitivity table via artifact_write.`,
      category: 'strategy',
      enabled: true,
      triggers: ['cost', 'budget', 'pricing', 'roi', 'calculate', 'token', 'economics'],
      createdAt: earlier,
      updatedAt: now,
    },
  ];

  const automations: AutomationJob[] = [
    {
      id: 'auto_ai_agent_radar',
      name: 'Autonomous Agent Ecosystem Radar',
      prompt: 'Search the web for the latest developments in open-source AI agents (Hermes, OpenClaw, Muse, MCP tooling, and agent memory architectures). Produce a concise executive brief artifact with 3 strategic takeaways for Kova.',
      cadence: 'daily',
      scheduleLabel: 'Daily at 08:00 local',
      status: 'active',
      lastRunSummary: 'Ready for first live autonomous run.',
      runCount: 0,
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'auto_infra_cost_check',
      name: 'Weekly Agent Token Budget Audit',
      prompt: 'Model monthly inference costs for 10,000 autonomous agent sessions averaging 4 tool turns and 6,500 tokens per session at $0.15 per 1M input tokens and $0.60 per 1M output tokens (70/30 input/output split). Use sandbox_compute and publish a breakdown table artifact.',
      cadence: 'weekly',
      scheduleLabel: 'Mondays at 09:00 local',
      status: 'active',
      lastRunSummary: 'Ready for first live autonomous run.',
      runCount: 0,
      createdAt: earlier,
      updatedAt: now,
    },
    {
      id: 'auto_memory_hygiene',
      name: 'Workspace Strategy & Next-Step Synthesis',
      prompt: 'Review our current Memory Vault using memory_recall and produce a prioritized 7-day engineering execution plan artifact for advancing Kova.',
      cadence: 'manual',
      scheduleLabel: 'On-demand execution',
      status: 'paused',
      lastRunSummary: 'Paused until triggered manually.',
      runCount: 0,
      createdAt: earlier,
      updatedAt: now,
    },
  ];

  return {
    soul,
    sessions,
    messagesBySession,
    memories,
    skills,
    automations,
    artifacts: [primaryArtifact],
    minis: createStarterMinis(now),
    scheduledRunLogs: [],
  };
}

export const STARTER_MISSIONS = [
  {
    label: 'Competitive Deep Dive',
    prompt:
      'Search the web for the latest capabilities of Hermes Agent, OpenClaw, and Muse, then write a crisp competitive teardown and 5 high-impact features Kova should ship next as an artifact.',
  },
  {
    label: 'Token Economics',
    prompt:
      'Use sandbox_compute to model monthly API costs for 25,000 Kova agent sessions averaging 5 tool turns (12,000 input tokens and 3,500 output tokens per session) at $0.25/1M input and $1.25/1M output, plus a 3x scale scenario. Publish a financial table artifact.',
  },
  {
    label: 'Forge a Skill',
    prompt:
      'Create a new reusable skill in my Skills Registry called "PR Security & Performance Reviewer" with concrete checklist instructions for auditing React + Express pull requests, and save a summary memory of our review standard.',
  },
  {
    label: 'Morning Radar',
    prompt:
      'Create a daily morning heartbeat automation called "AI Infrastructure Briefing" that tracks model releases and agent frameworks, and summarize how Kova will execute it.',
  },
] as const;
