import { GoogleGenAI } from '@google/genai';
import { estimateCharsToTokens } from '../src/lib/budgetMath.ts';
import type {
  AgentSkill,
  DecisionEvaluationAnswer,
  DecisionEvaluationRequest,
  DecisionEvaluationResponse,
  DecisionRoutingSummary,
  ThinkingDepth,
} from '../src/lib/types.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { getGeminiOrGoogleApiKey } from './secretsProxy.ts';

export const DECISIONS_MODEL = 'gemini-decision-1';

let cachedDecisionsClient: GoogleGenAI | null = null;

export function getDecisionsClient(): GoogleGenAI {
  const apiKey = getGeminiOrGoogleApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY (or GOOGLE_API_KEY) is not configured on the server. Add your key in Settings > Secrets.',
    );
  }
  if (!cachedDecisionsClient) {
    cachedDecisionsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedDecisionsClient;
}

const THINKING_BY_CHOICE: Record<string, ThinkingDepth> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  xhigh: 'XHIGH',
};

/**
 * Calibrated zero-output-token mission router + progressive skill gate using gemini-decision-1.
 * Evaluates web search necessity, reasoning depth, Harness² escalation, and per-skill relevance
 * in one batched request with zero generated output tokens.
 */
export async function routeMissionDecision(params: {
  prompt: string;
  skills: AgentSkill[];
  contextBrief?: string;
  memoryCount: number;
}): Promise<DecisionRoutingSummary> {
  const startedAt = Date.now();
  assertWithinBudget();
  const ai = getDecisionsClient();
  const enabledSkills = params.skills.filter((s) => s.enabled).slice(0, 12);

  const inputPayload = {
    user_mission: params.prompt.slice(0, 8000),
    has_live_context: Boolean(params.contextBrief?.trim()),
    memory_vault_count: params.memoryCount,
    available_skills: enabledSkills.map((s, idx) => ({
      key: `skill_${idx}`,
      slug: s.slug,
      description: s.description,
      triggers: s.triggers,
    })),
  };

  type QuestionMap = Record<
    string,
    | {
        type: 'noul';
        instructions: string;
        criteria?: { true_description: string; false_description: string };
      }
    | { type: 'choice'; instructions: string; criteria: Record<string, string> }
    | { type: 'score'; instructions: string; criteria: string[] }
  >;

  const questions: QuestionMap = {
    needs_web_search: {
      type: 'noul',
      instructions:
        'Does user_mission require current external facts, recent releases, live pricing, web links, or public documentation beyond local workspace context?',
      criteria: {
        true_description: 'Requires fresh external facts, news, releases, or web citations.',
        false_description: 'Can be solved cleanly from reasoning, math, or local workspace memory.',
      },
    },
    complexity_tier: {
      type: 'choice',
      instructions:
        'Which execution tier best fits user_mission without over-spending tokens?',
      criteria: {
        deep_research: 'Multi-source web research, synthesis, or comparative teardown.',
        direct_answer: 'Straightforward explanation, quick edit, or concise factual reply.',
        harness_recursive:
          'High-stakes open-ended architecture, strategy, or complex multi-angle deliverable benefiting from Propose-Probe-Compose.',
        tool_execution:
          'Requires calling workspace tools (math sandbox, artifact studio, skill creation, or scheduling).',
      },
    },
    recommended_thinking: {
      type: 'choice',
      instructions: 'What reasoning depth balances answer quality and latency for user_mission?',
      criteria: {
        high: 'Deep architecture, thorough trade-off synthesis, or multi-step planning.',
        low: 'Simple, direct question needing minimal reasoning.',
        medium: 'Standard tool use, concise analysis, or focused coding.',
        xhigh: 'Extreme adversarial audit, formal verification, or complex strategic blueprint.',
      },
    },
    use_harness: {
      type: 'noul',
      instructions:
        'Would user_mission meaningfully improve from multi-candidate Propose-Probe-Compose verification rather than a single direct pass?',
      criteria: {
        true_description:
          'Complex design, ambiguous trade-offs, competitive strategy, or high-impact deliverable.',
        false_description:
          'Routine lookup, simple calculation, or straightforward single-step request.',
      },
    },
  };

  enabledSkills.forEach((sk, idx) => {
    questions[`skill_${idx}`] = {
      type: 'noul',
      instructions: `Should skill "${sk.name}" (${sk.description}) be pre-loaded into context for user_mission?`,
      criteria: {
        true_description: 'The skill instructions directly guide execution of user_mission.',
        false_description: 'Unrelated or unnecessary for user_mission.',
      },
    };
  });

  const inputText = JSON.stringify(inputPayload);
  const result = await ai.decisions.create({
    model: DECISIONS_MODEL,
    input: [{ type: 'text', text: inputText }],
    questions: questions as never,
  });

  const estimatedInputTokens = estimateCharsToTokens(
    inputText.length + JSON.stringify(questions).length,
  );
  const recorded = recordGeminiUsage({
    model: DECISIONS_MODEL,
    promptTokens: estimatedInputTokens,
    outputTokens: 0,
    thoughtTokens: 0,
  });

  if (!result.answers) {
    throw new Error('Decision model blocked or returned no answers for mission routing.');
  }

  const webAns = result.answers.needs_web_search;
  const tierAns = result.answers.complexity_tier;
  const thinkAns = result.answers.recommended_thinking;
  const harnessAns = result.answers.use_harness;

  const webProb = webAns?.type === 'noul' ? webAns.noul : 0.5;
  const harnessProb = harnessAns?.type === 'noul' ? harnessAns.noul : 0.3;
  const complexityTier = tierAns?.type === 'choice' ? tierAns.choice : 'tool_execution';
  const rawThinking = thinkAns?.type === 'choice' ? thinkAns.choice : 'medium';

  const scoredSkills: Array<{ slug: string; prob: number }> = [];
  enabledSkills.forEach((sk, idx) => {
    const ans = result.answers?.[`skill_${idx}`];
    if (ans?.type === 'noul' && ans.noul >= 0.58) {
      scoredSkills.push({ slug: sk.slug, prob: ans.noul });
    }
  });
  scoredSkills.sort((a, b) => b.prob - a.prob);

  return {
    modelUsed: DECISIONS_MODEL,
    recommendedThinking: THINKING_BY_CHOICE[rawThinking] ?? 'MEDIUM',
    complexityTier,
    needsWebSearch: webProb >= 0.55,
    webSearchProbability: Number(webProb.toFixed(3)),
    useHarness: harnessProb >= 0.72 || complexityTier === 'harness_recursive',
    harnessProbability: Number(harnessProb.toFixed(3)),
    selectedSkillSlugs: scoredSkills.slice(0, 2).map((s) => s.slug),
    durationMs: Math.max(1, Date.now() - startedAt),
    outputTokens: 0,
    estimatedInputTokens,
    costInr: recorded.lastCostInr,
  };
}

export interface CandidateJudgeInput {
  id: string;
  angle: string;
  draftReply: string;
  toolSummary: string;
}

export interface CandidateJudgeScore {
  id: string;
  accuracyScore: number;
  completenessScore: number;
  actionabilityScore: number;
  answersPromptProb: number;
  compositeScore: number;
}

/**
 * Evaluates multiple Harness² candidate outputs without ground truth using batched rubric scores
 * and noul faithfulness checks via gemini-decision-1 (zero output tokens).
 */
export async function judgeHarnessCandidates(params: {
  prompt: string;
  candidates: CandidateJudgeInput[];
  tokenUsageOut?: {
    promptTokens: number;
    outputTokens: number;
    thoughtTokens: number;
    totalTokens: number;
    costInr?: number;
  };
}): Promise<CandidateJudgeScore[]> {
  assertWithinBudget();
  const ai = getDecisionsClient();

  const inputPayload = {
    user_mission: params.prompt.slice(0, 4000),
    candidates: params.candidates.map((c) => ({
      id: c.id,
      strategy_angle: c.angle,
      tools_used: c.toolSummary.slice(0, 600),
      candidate_output: c.draftReply.slice(0, 4000),
    })),
  };

  const accuracyCriteria = [
    'Contains clear errors, contradictions, or unsupported guesses.',
    'Partially accurate with minor gaps or vague reasoning.',
    'Accurate and well-reasoned across key technical points.',
    'Highly accurate, grounded in tool/search outputs, and internally consistent.',
  ];

  const completenessCriteria = [
    'Misses core parts of user_mission.',
    'Covers main question superficially.',
    'Addresses most requirements cleanly.',
    'Thorough, structured, and covers edge cases and concrete deliverables.',
  ];

  const actionabilityCriteria = [
    'Abstract filler with no concrete next steps.',
    'Some useful advice but lacks specifics.',
    'Clear, specific recommendations or code/specs.',
    'Immediately actionable, concrete, and high-signal.',
  ];

  const questions: Record<string, unknown> = {};
  params.candidates.forEach((c, idx) => {
    questions[`cand_${idx}_accuracy`] = {
      type: 'score',
      instructions: `Rate the factual accuracy and grounding of candidate "${c.id}" (${c.angle}) for user_mission.`,
      criteria: accuracyCriteria,
    };
    questions[`cand_${idx}_completeness`] = {
      type: 'score',
      instructions: `Rate how completely candidate "${c.id}" (${c.angle}) satisfies all parts of user_mission.`,
      criteria: completenessCriteria,
    };
    questions[`cand_${idx}_actionability`] = {
      type: 'score',
      instructions: `Rate how concrete and actionable candidate "${c.id}" (${c.angle}) is.`,
      criteria: actionabilityCriteria,
    };
    questions[`cand_${idx}_answers`] = {
      type: 'noul',
      instructions: `Does candidate "${c.id}" directly answer user_mission without fluff or evasion?`,
      criteria: {
        true_description: 'Directly addresses the prompt with concrete substance.',
        false_description: 'Off-topic, evasive, or incomplete.',
      },
    };
  });

  const inputText = JSON.stringify(inputPayload);
  const result = await ai.decisions.create({
    model: DECISIONS_MODEL,
    input: [{ type: 'text', text: inputText }],
    questions: questions as never,
  });

  const judgePromptTokens = estimateCharsToTokens(
    inputText.length + JSON.stringify(questions).length,
  );
  const recorded = recordGeminiUsage({
    model: DECISIONS_MODEL,
    promptTokens: judgePromptTokens,
    outputTokens: 0,
    thoughtTokens: 0,
  });

  if (params.tokenUsageOut) {
    params.tokenUsageOut.promptTokens += judgePromptTokens;
    params.tokenUsageOut.totalTokens += judgePromptTokens;
    params.tokenUsageOut.costInr = Number(
      ((params.tokenUsageOut.costInr ?? 0) + recorded.lastCostInr).toFixed(6),
    );
  }

  if (!result.answers) {
    throw new Error('Decision model returned no evaluation answers for Harness² candidates.');
  }

  const maxRubric = 3;
  return params.candidates.map((c, idx) => {
    const accAns = result.answers?.[`cand_${idx}_accuracy`];
    const compAns = result.answers?.[`cand_${idx}_completeness`];
    const actAns = result.answers?.[`cand_${idx}_actionability`];
    const directAns = result.answers?.[`cand_${idx}_answers`];

    const accuracyScore = accAns?.type === 'score' ? accAns.score / maxRubric : 0.5;
    const completenessScore = compAns?.type === 'score' ? compAns.score / maxRubric : 0.5;
    const actionabilityScore = actAns?.type === 'score' ? actAns.score / maxRubric : 0.5;
    const answersPromptProb = directAns?.type === 'noul' ? directAns.noul : 0.5;

    const compositeScore = Number(
      (
        accuracyScore * 0.35 +
        completenessScore * 0.3 +
        actionabilityScore * 0.2 +
        answersPromptProb * 0.15
      ).toFixed(4),
    );

    return {
      id: c.id,
      accuracyScore: Number(accuracyScore.toFixed(3)),
      completenessScore: Number(completenessScore.toFixed(3)),
      actionabilityScore: Number(actionabilityScore.toFixed(3)),
      answersPromptProb: Number(answersPromptProb.toFixed(3)),
      compositeScore,
    };
  });
}

/**
 * Evaluates whether a scheduled automation should burn full agent tokens on this run.
 */
export async function evaluateAutomationGate(params: {
  name: string;
  prompt: string;
  conditionPrompt: string;
  lastRunSummary: string;
}): Promise<{ shouldRun: boolean; probability: number; confidence: number; durationMs: number }> {
  const startedAt = Date.now();
  assertWithinBudget();
  const ai = getDecisionsClient();

  const payload = {
    automation_name: params.name,
    task_prompt: params.prompt,
    last_run_summary: params.lastRunSummary,
    current_timestamp: new Date().toISOString(),
  };

  const payloadText = JSON.stringify(payload);
  const result = await ai.decisions.create({
    model: DECISIONS_MODEL,
    input: [{ type: 'text', text: payloadText }],
    questions: {
      should_execute: {
        type: 'noul',
        instructions: `Given this automation state, does the trigger condition hold? Condition: ${params.conditionPrompt}`,
        criteria: {
          true_description: 'The condition holds and the full automation mission should run now.',
          false_description: 'The condition does not hold; skip running the full agent.',
        },
      },
    },
  });

  recordGeminiUsage({
    model: DECISIONS_MODEL,
    promptTokens: estimateCharsToTokens(payloadText.length + params.conditionPrompt.length + 180),
    outputTokens: 0,
    thoughtTokens: 0,
  });

  const ans = result.answers?.should_execute;
  if (!ans || ans.type !== 'noul') {
    throw new Error('Decision model could not evaluate the automation gate.');
  }

  return {
    shouldRun: ans.noul >= 0.55,
    probability: Number(ans.noul.toFixed(3)),
    confidence: Number(ans.confidence.toFixed(3)),
    durationMs: Math.max(1, Date.now() - startedAt),
  };
}

/**
 * Direct Decision Model evaluator for custom user-defined noul, choice, and score questions.
 */
export async function evaluateCustomDecision(
  req: DecisionEvaluationRequest,
): Promise<DecisionEvaluationResponse> {
  const startedAt = Date.now();
  assertWithinBudget();
  const ai = getDecisionsClient();

  const questionMap: Record<string, unknown> = {};
  const orderedIds: string[] = [];

  for (const q of req.questions.slice(0, 50)) {
    const safeKey = q.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || `q_${orderedIds.length}`;
    orderedIds.push(safeKey);

    if (q.type === 'noul') {
      const crit =
        q.criteria && !Array.isArray(q.criteria) && q.criteria.true_description && q.criteria.false_description
          ? {
              true_description: String(q.criteria.true_description),
              false_description: String(q.criteria.false_description),
            }
          : undefined;
      questionMap[safeKey] = {
        type: 'noul',
        instructions: q.instructions.slice(0, 1200),
        ...(crit ? { criteria: crit } : {}),
      };
    } else if (q.type === 'choice') {
      const critObj: Record<string, string> = {};
      if (q.criteria && !Array.isArray(q.criteria)) {
        for (const [k, v] of Object.entries(q.criteria)) {
          const cleanKey = k.trim();
          if (cleanKey) critObj[cleanKey] = String(v ?? '');
        }
      }
      if (Object.keys(critObj).length < 2) {
        throw new Error(`Choice question "${safeKey}" requires at least 2 option keys.`);
      }
      questionMap[safeKey] = {
        type: 'choice',
        instructions: q.instructions.slice(0, 1200),
        criteria: critObj,
      };
    } else if (q.type === 'score') {
      const critArr = Array.isArray(q.criteria)
        ? q.criteria.map((c) => String(c).trim()).filter(Boolean)
        : [];
      if (critArr.length < 2) {
        throw new Error(`Score question "${safeKey}" requires at least 2 ordered rubric levels.`);
      }
      questionMap[safeKey] = {
        type: 'score',
        instructions: q.instructions.slice(0, 1200),
        criteria: critArr,
      };
    }
  }

  const boundedInput = req.input.slice(0, 32000);
  const result = await ai.decisions.create({
    model: DECISIONS_MODEL,
    input: [{ type: 'text', text: boundedInput }],
    questions: questionMap as never,
  });

  const estimatedInputTokens = estimateCharsToTokens(
    boundedInput.length + JSON.stringify(questionMap).length,
  );
  const recorded = recordGeminiUsage({
    model: DECISIONS_MODEL,
    promptTokens: estimatedInputTokens,
    outputTokens: 0,
    thoughtTokens: 0,
  });

  if (!result.answers) {
    throw new Error('Decision model returned no answers (input may have been blocked by safety filters).');
  }

  const answers: DecisionEvaluationAnswer[] = [];
  for (const key of orderedIds) {
    const ans = result.answers[key];
    if (!ans) continue;
    if (ans.type === 'noul') {
      answers.push({
        id: key,
        type: 'noul',
        noul: Number(ans.noul.toFixed(4)),
        confidence: Number(ans.confidence.toFixed(4)),
      });
    } else if (ans.type === 'choice') {
      answers.push({
        id: key,
        type: 'choice',
        choice: ans.choice,
        confidence: Number(ans.confidence.toFixed(4)),
        probabilities: ans.probabilities,
      });
    } else if (ans.type === 'score') {
      answers.push({
        id: key,
        type: 'score',
        score: Number(ans.score.toFixed(4)),
        confidence: Number(ans.confidence.toFixed(4)),
        probabilities: ans.probabilities,
        legend: ans.legend,
      });
    }
  }

  return {
    modelUsed: DECISIONS_MODEL,
    durationMs: Math.max(1, Date.now() - startedAt),
    outputTokens: 0,
    estimatedInputTokens,
    costInr: recorded.lastCostInr,
    answers,
  };
}
