import { ThinkingLevel, Type } from '@google/genai';
import { generateEntityId } from '../src/lib/agentEngine.ts';
import type {
  AgentRunMutations,
  AgentRunRequest,
  AgentRunResponse,
  CitationLink,
  DecisionRoutingSummary,
  HarnessCandidateSummary,
  HarnessEvolutionProposal,
  HarnessRunReport,
  TokenUsageSummary,
  ToolTraceStep,
} from '../src/lib/types.ts';
import {
  addTokenUsage,
  extractUsageMetadata,
  FALLBACK_FREE_MODEL,
  getGeminiClient,
  isQuotaExceededError,
  PRIMARY_FREE_MODEL,
  runKovaAgent,
  withRetry,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { judgeHarnessCandidates } from './decisionEngine.ts';
import type { AgentLiveEvent } from '../src/lib/liveActivity.ts';

interface ProposedAngle {
  id: string;
  angle: string;
  directive: string;
}

const ANGLE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    angles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          angle: { type: Type.STRING },
          directive: { type: Type.STRING },
        },
        required: ['id', 'angle', 'directive'],
      },
    },
  },
  required: ['angles'],
};

const EVOLUTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    target: { type: Type.STRING },
    title: { type: Type.STRING },
    rationale: { type: Type.STRING },
    content: { type: Type.STRING },
    triggers: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ['target', 'title', 'rationale', 'content'],
};

async function proposeStrategyAngles(
  prompt: string,
  count: number,
  tokenUsage: TokenUsageSummary,
): Promise<ProposedAngle[]> {
  assertWithinBudget();
  const ai = getGeminiClient();

  const callPropose = async (model: string) =>
    withRetry(() =>
      ai.models.generateContent({
        model,
        contents: `Generate ${count} distinct, complementary problem-solving angles (Harness² Propose phase) to attack this mission independently before contrasting results.\n\nMission:\n${prompt.slice(0, 3000)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: ANGLE_SCHEMA,
        },
      }),
    );

  let usedModel = PRIMARY_FREE_MODEL;
  let response;
  try {
    response = await callPropose(PRIMARY_FREE_MODEL);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      usedModel = FALLBACK_FREE_MODEL;
      response = await callPropose(FALLBACK_FREE_MODEL);
    } else {
      throw err;
    }
  }

  const usage = extractUsageMetadata(response);
  const recorded = recordGeminiUsage({
    model: usedModel,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });
  usage.costInr = recorded.lastCostInr;
  addTokenUsage(tokenUsage, usage);

  const parsed = JSON.parse(response.text || '{}') as { angles?: ProposedAngle[] };
  const valid = (parsed.angles ?? [])
    .filter((a) => a && typeof a.angle === 'string' && typeof a.directive === 'string')
    .slice(0, count)
    .map((a, idx) => ({
      id: (a.id || `probe_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24),
      angle: a.angle.trim().slice(0, 80),
      directive: a.directive.trim().slice(0, 500),
    }));

  if (valid.length >= 2) {
    return valid;
  }

  return [
    {
      id: 'first_principles',
      angle: 'First-Principles Architecture',
      directive: 'Decompose the problem from core constraints, invariants, and concrete deliverables.',
    },
    {
      id: 'adversarial_audit',
      angle: 'Adversarial Edge Cases & Tradeoffs',
      directive: 'Stress-test failure modes, hidden costs, benchmarks, and security/operational risks.',
    },
    {
      id: 'pragmatic_execution',
      angle: 'Pragmatic Execution & Numbers',
      directive: 'Prioritize fast, verifiable steps, deterministic math, and immediate next actions.',
    },
  ].slice(0, count);
}

async function distillHarnessLesson(params: {
  prompt: string;
  candidates: HarnessCandidateSummary[];
  winningCandidateId: string;
  tokenUsage: TokenUsageSummary;
}): Promise<HarnessEvolutionProposal | undefined> {
  const ai = getGeminiClient();
  const winner = params.candidates.find((c) => c.id === params.winningCandidateId);
  const scoreTable = params.candidates
    .map(
      (c) =>
        `- ${c.id} (${c.angle}): composite=${c.compositeScore}, accuracy=${c.accuracyScore}, completeness=${c.completenessScore}, actionability=${c.actionabilityScore} | summary: ${c.summary}`,
    )
    .join('\n');

  const promptText = `You are Harness², evolving an autonomous agent's readable harness text (Skill SOP, Memory rule, or SOUL addendum) after comparing candidate probes without ground truth.

Mission: ${params.prompt.slice(0, 1200)}
Winning Angle: ${winner?.angle ?? params.winningCandidateId}
Probe Scores:
${scoreTable}

Distill ONE reusable, concrete harness improvement rule or SOP (max 900 chars) so future runs adopt what made the winning strategy stronger and avoid weaker traps. Pick target "skill", "memory", or "soul".`;

  try {
    assertWithinBudget();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: PRIMARY_FREE_MODEL,
        contents: promptText,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: EVOLUTION_SCHEMA,
        },
      }),
    );
    const usage = extractUsageMetadata(response);
    const recorded = recordGeminiUsage({
      model: PRIMARY_FREE_MODEL,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
    });
    usage.costInr = recorded.lastCostInr;
    addTokenUsage(params.tokenUsage, usage);
    const parsed = JSON.parse(response.text || '{}') as Partial<HarnessEvolutionProposal>;
    if (!parsed.title || !parsed.content || !parsed.rationale) return undefined;
    const target: 'skill' | 'soul' | 'memory' =
      parsed.target === 'skill' || parsed.target === 'soul' || parsed.target === 'memory'
        ? parsed.target
        : 'skill';
    return {
      target,
      title: String(parsed.title).trim().slice(0, 100),
      rationale: String(parsed.rationale).trim().slice(0, 260),
      content: String(parsed.content).trim().slice(0, 1800),
      triggers: Array.isArray(parsed.triggers)
        ? parsed.triggers.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
        : undefined,
      category: target === 'skill' ? 'strategy' : target === 'memory' ? 'procedure' : undefined,
    };
  } catch {
    return undefined;
  }
}

function isStemOrCriticalProblem(prompt: string): boolean {
  return /\b(physics|math|mathematics|calculus|integral|derivative|differential|equation|eigen|matrix|quantum|relativity|thermo|thermodynamics|entropy|orbital|kinematics|electromagnet|maxwell|hamiltonian|lagrangian|navier|fluid|circuit|probability|combinatorics|theorem|proof|olympiad|energy|grid|climate|epidemiology|geopolit|macroeconomic|systemic|optimization|simulate|compute)\b/i.test(
    prompt,
  );
}

const STEM_CRITICAL_ANGLES: ProposedAngle[] = [
  {
    id: 'first_principles_derivation',
    angle: 'First-Principles & Conservation Derivation',
    directive:
      'Derive the exact governing equations from conservation laws, symmetries, and dimensional analysis before plugging in numbers.',
  },
  {
    id: 'deterministic_numerical_audit',
    angle: 'Deterministic Numerical & Limiting-Case Audit',
    directive:
      'Solve and cross-check every calculation, integral, root, or matrix using `stem_solve` and `sandbox_compute`, then verify asymptotic/limiting cases (x->0, x->infinity).',
  },
  {
    id: 'real_world_constraints',
    angle: 'Adversarial Constraints & Order-of-Magnitude Sanity',
    directive:
      'Stress-test hidden physical/real-world assumptions, boundary conditions, relativistic/quantum regimes, or second-order systemic effects.',
  },
];

/**
 * Executes Google Research Harness² recursive Propose → Probe → Decision-Score → Compose loop.
 */
export async function runHarnessLoop(
  req: AgentRunRequest,
  options: {
    preloadedSkillSlugs?: string[];
    decisionRouting?: DecisionRoutingSummary;
    onEvent?: (evt: AgentLiveEvent) => void;
  } = {},
): Promise<AgentRunResponse> {
  const startedAt = Date.now();
  assertWithinBudget();
  const emit = options.onEvent;
  const totalTokenUsage: TokenUsageSummary = {
    promptTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    costInr: 0,
  };
  const combinedTraces: ToolTraceStep[] = [];
  const citationsMap = new Map<string, CitationLink>();
  const combinedMutations: AgentRunMutations = {
    newMemories: [],
    newArtifacts: [],
    newSkills: [],
    updatedSkills: [],
    newAutomations: [],
    recalledMemoryIds: [],
    loadedSkillSlugs: [...(options.preloadedSkillSlugs ?? [])],
  };

  // Phase 1: Propose diverse strategy angles (fast-path STEM & World-Critical problems to save ~2-3s latency)
  const probeCount = req.thinkingLevel === 'HIGH' || req.thinkingLevel === 'XHIGH' ? 3 : 2;
  const proposeStart = Date.now();
  const proposeStepId = generateEntityId('step');
  emit?.({
    type: 'phase',
    phase: `Harness² Phase 1/4: Proposing ${probeCount} independent strategy angles…`,
  });
  emit?.({
    type: 'tool_start',
    id: proposeStepId,
    toolName: 'harness_propose',
    label: `Generating ${probeCount} parallel exploration strategies…`,
  });
  const stemFastPath = isStemOrCriticalProblem(req.prompt);
  const angles = stemFastPath
    ? STEM_CRITICAL_ANGLES.slice(0, probeCount)
    : await proposeStrategyAngles(req.prompt, probeCount, totalTokenUsage);
  const proposeDuration = Math.max(1, Date.now() - proposeStart);
  combinedTraces.push({
    id: generateEntityId('trace'),
    toolName: 'harness_propose',
    label: stemFastPath
      ? `Harness² STEM fast-path launched ${angles.length} verification probes (0 propose tokens)`
      : `Harness² proposed ${angles.length} candidate strategies`,
    inputSummary: angles.map((a) => a.angle).join(' · '),
    outputSummary: stemFastPath
      ? 'Selected orthogonal first-principles, deterministic numerical, and adversarial constraint probes'
      : `Generated ${angles.length} orthogonal exploration angles`,
    status: 'completed',
    durationMs: proposeDuration,
  });
  emit?.({
    type: 'tool_done',
    id: proposeStepId,
    toolName: 'harness_propose',
    label: `Proposed ${angles.length} strategies: ${angles.map((a) => a.angle).join(' · ').slice(0, 90)}`,
    status: 'completed',
    durationMs: proposeDuration,
  });

  // Phase 2: Parallel Probe execution in isolated contexts
  const probeDepth = req.thinkingLevel === 'XHIGH' ? 'MEDIUM' : 'LOW';
  emit?.({
    type: 'phase',
    phase: `Harness² Phase 2/4: Running ${angles.length} parallel probes…`,
  });
  const probeResults = await Promise.all(
    angles.map(async (angle) => {
      const probeStepId = generateEntityId('step');
      emit?.({
        type: 'tool_start',
        id: probeStepId,
        toolName: 'harness_probe',
        label: `Running probe: ${angle.angle}`,
        detail: angle.directive.slice(0, 100),
      });
      const probePrompt = `[Harness² Probe — ${angle.angle}]\nStrategy Directive: ${angle.directive}\n\nSolve the mission below concisely using tools as needed, focusing on this angle without calling artifact_write:\n${req.prompt}`;
      const res = await runKovaAgent(
        {
          ...req,
          prompt: probePrompt,
          history: [],
          thinkingLevel: probeDepth,
        },
        {
          isSubagent: true,
          maxTurns: 3,
          skipHistory: true,
          preloadedSkillSlugs: options.preloadedSkillSlugs,
        },
      );
      emit?.({
        type: 'tool_done',
        id: probeStepId,
        toolName: 'harness_probe',
        label: `Probe complete: ${angle.angle}`,
        status: 'completed',
        durationMs: res.durationMs,
      });
      return { angle, res };
    }),
  );

  for (const { angle, res } of probeResults) {
    addTokenUsage(totalTokenUsage, res.tokenUsage);
    for (const c of res.citations) {
      if (!citationsMap.has(c.uri)) citationsMap.set(c.uri, c);
    }
    for (const memId of res.mutations.recalledMemoryIds) {
      if (!combinedMutations.recalledMemoryIds.includes(memId)) {
        combinedMutations.recalledMemoryIds.push(memId);
      }
    }
    combinedMutations.newMemories.push(...res.mutations.newMemories);
    for (const slug of res.mutations.loadedSkillSlugs ?? []) {
      if (!combinedMutations.loadedSkillSlugs?.includes(slug)) {
        combinedMutations.loadedSkillSlugs?.push(slug);
      }
    }
    combinedTraces.push({
      id: generateEntityId('trace'),
      toolName: 'harness_probe',
      label: `Probe "${angle.angle}" (${res.tokenUsage?.totalTokens.toLocaleString('en-US') ?? 0} tok)`,
      inputSummary: angle.directive.slice(0, 120),
      outputSummary: res.reply.replace(/\s+/g, ' ').slice(0, 180),
      status: 'completed',
      durationMs: res.durationMs,
    });
  }

  // Phase 3: Contrastive Scoring with gemini-decision-1 (zero output tokens)
  const judgeStart = Date.now();
  const judgeStepId = generateEntityId('step');
  emit?.({
    type: 'phase',
    phase: 'Harness² Phase 3/4: Scoring candidates with Decision Model…',
  });
  emit?.({
    type: 'tool_start',
    id: judgeStepId,
    toolName: 'decision_judge',
    label: `Scoring ${probeResults.length} candidate solutions…`,
  });
  const scores = await judgeHarnessCandidates({
    prompt: req.prompt,
    candidates: probeResults.map(({ angle, res }) => ({
      id: angle.id,
      angle: angle.angle,
      draftReply: res.reply,
      toolSummary: res.toolTraces.map((t) => `${t.toolName}: ${t.label}`).join('; '),
    })),
    tokenUsageOut: totalTokenUsage,
  });

  const candidateSummaries: HarnessCandidateSummary[] = probeResults.map(({ angle, res }, idx) => {
    const sc = scores[idx];
    return {
      id: angle.id,
      angle: angle.angle,
      summary: res.reply.replace(/\s+/g, ' ').slice(0, 220),
      compositeScore: sc?.compositeScore ?? 0.5,
      accuracyScore: sc?.accuracyScore ?? 0.5,
      completenessScore: sc?.completenessScore ?? 0.5,
      actionabilityScore: sc?.actionabilityScore ?? 0.5,
      answersPromptProb: sc?.answersPromptProb ?? 0.5,
      durationMs: res.durationMs,
      tokenUsage: res.tokenUsage ?? {
        promptTokens: 0,
        outputTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
      },
    };
  });

  const sortedCandidates = [...candidateSummaries].sort(
    (a, b) => b.compositeScore - a.compositeScore,
  );
  const winner = sortedCandidates[0] ?? candidateSummaries[0];
  const judgeDuration = Math.max(1, Date.now() - judgeStart);

  combinedTraces.push({
    id: generateEntityId('trace'),
    toolName: 'decision_judge',
    label: `Decision Model ranked ${candidateSummaries.length} probes (0 output tokens)`,
    inputSummary: 'gemini-decision-1 rubric: accuracy, completeness, actionability, prompt fit',
    outputSummary: `Winner: ${winner.angle} (score ${winner.compositeScore.toFixed(2)})`,
    status: 'completed',
    durationMs: judgeDuration,
  });
  emit?.({
    type: 'tool_done',
    id: judgeStepId,
    toolName: 'decision_judge',
    label: `Top probe: ${winner.angle} (${winner.compositeScore.toFixed(2)})`,
    status: 'completed',
    durationMs: judgeDuration,
  });

  // Phase 4: Contrastive Compose + Artifact generation
  emit?.({
    type: 'phase',
    phase: 'Harness² Phase 4/4: Composing verified final deliverable…',
  });
  const probeDossier = probeResults
    .map(({ angle, res }) => {
      const sc = candidateSummaries.find((c) => c.id === angle.id);
      return `### Candidate: ${angle.angle} (id=${angle.id}, score=${sc?.compositeScore.toFixed(3) ?? 'n/a'}, accuracy=${sc?.accuracyScore.toFixed(2)}, completeness=${sc?.completenessScore.toFixed(2)}, actionability=${sc?.actionabilityScore.toFixed(2)})\n${res.reply.slice(0, 3500)}`;
    })
    .join('\n\n');

  const composePrompt = `Original User Mission:
${req.prompt}

# Harness² Contrastive Probe Dossier (Scored by gemini-decision-1)
Highest-scoring probe: **${winner.angle}** (${winner.compositeScore.toFixed(3)})

${probeDossier}

# Composition Instructions
1. Contrast the strengths and blind spots across these probes — do NOT blindly copy only one if another surfaced valid edge cases, verified math, or citations.
2. Produce the strongest, fully verified final synthesis for the user.
3. If the mission asks for a spec, code, table, or plan, call \`artifact_write\` with the final polished deliverable.
4. Keep your final response crisp, high-signal, and directly grounded.`;

  const composeRes = await runKovaAgent(
    {
      ...req,
      prompt: composePrompt,
    },
    {
      preloadedSkillSlugs: combinedMutations.loadedSkillSlugs,
      isSubagent: false,
      maxTurns: 4,
      onEvent: emit,
    },
  );

  addTokenUsage(totalTokenUsage, composeRes.tokenUsage);
  for (const c of composeRes.citations) {
    if (!citationsMap.has(c.uri)) citationsMap.set(c.uri, c);
  }
  combinedMutations.newMemories.push(...composeRes.mutations.newMemories);
  combinedMutations.newArtifacts.push(...composeRes.mutations.newArtifacts);
  combinedMutations.newSkills.push(...composeRes.mutations.newSkills);
  combinedMutations.updatedSkills.push(...composeRes.mutations.updatedSkills);
  combinedMutations.newAutomations.push(...composeRes.mutations.newAutomations);
  for (const memId of composeRes.mutations.recalledMemoryIds) {
    if (!combinedMutations.recalledMemoryIds.includes(memId)) {
      combinedMutations.recalledMemoryIds.push(memId);
    }
  }
  combinedTraces.push(...composeRes.toolTraces);

  // Phase 5: Harness-Level Recursion (distill reusable readable text rule/skill proposal)
  const evolutionProposal = await distillHarnessLesson({
    prompt: req.prompt,
    candidates: candidateSummaries,
    winningCandidateId: winner.id,
    tokenUsage: totalTokenUsage,
  });

  const harnessReport: HarnessRunReport = {
    winningCandidateId: winner.id,
    candidates: candidateSummaries,
    evolutionProposal,
  };

  return {
    reply: composeRes.reply,
    modelUsed: composeRes.modelUsed,
    thinkingLevel: composeRes.thinkingLevel,
    executionMode: 'harness',
    decisionRouting: options.decisionRouting,
    harnessReport,
    durationMs: Math.max(1, Date.now() - startedAt),
    toolTraces: combinedTraces,
    citations: Array.from(citationsMap.values()).slice(0, 12),
    mutations: combinedMutations,
    tokenUsage: totalTokenUsage,
    thinkingTrace: composeRes.thinkingTrace,
  };
}
