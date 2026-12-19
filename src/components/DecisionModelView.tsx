import { useState } from 'react';
import { AlertCircle, Loader2, Play, Plus, Scale, Trash2 } from 'lucide-react';
import { formatInrAmount } from '../lib/budgetMath';
import type {
  DecisionEvaluationAnswer,
  DecisionEvaluationResponse,
  DecisionQuestionSpec,
} from '../lib/types';

interface EditableQuestion {
  id: string;
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  trueDesc: string;
  falseDesc: string;
  choicePairs: Array<{ key: string; description: string }>;
  scoreLevels: string[];
}

interface DecisionPreset {
  label: string;
  description: string;
  input: string;
  questions: EditableQuestion[];
}

const DECISION_PRESETS: DecisionPreset[] = [
  {
    label: 'Agent Mission Router',
    description: 'Routes depth, web search, and Harness² escalation with 0 generated tokens.',
    input:
      'Audit our React + Express authentication middleware against CSRF, session fixation, and token leakage, then write a prioritized remediation spec and TypeScript patch.',
    questions: [
      {
        id: 'needs_web_search',
        type: 'noul',
        instructions: 'Does this request require live web search or current external documentation?',
        trueDesc: 'Requires external release notes, live pricing, or public web docs.',
        falseDesc: 'Solved from engineering analysis and local context.',
        choicePairs: [],
        scoreLevels: [],
      },
      {
        id: 'execution_tier',
        type: 'choice',
        instructions: 'Which execution strategy best fits this request?',
        trueDesc: '',
        falseDesc: '',
        choicePairs: [
          { key: 'direct_answer', description: 'Quick direct answer without heavy tooling.' },
          { key: 'harness_recursive', description: 'High-stakes multi-angle Harness² Propose-Probe-Compose.' },
          { key: 'tool_execution', description: 'Standard single-pass tool and artifact execution.' },
        ],
        scoreLevels: [],
      },
      {
        id: 'risk_severity',
        type: 'score',
        instructions: 'How high is the architectural/security risk level of this mission?',
        trueDesc: '',
        falseDesc: '',
        choicePairs: [],
        scoreLevels: [
          'Routine formatting or low-impact informational task',
          'Standard feature work with localized blast radius',
          'Significant cross-service API or state mutation',
          'Security-critical auth, secrets, or persistence boundary',
        ],
      },
    ],
  },
  {
    label: 'Support & Bug Triage',
    description: 'Classifies defects, assigns routing department, and scores churn risk.',
    input:
      'Customer message: "Export fails silently on Safari 18 with a blank CSV download, works on Chrome. Need this fixed before Friday billing close or we switch vendors."',
    questions: [
      {
        id: 'is_defect',
        type: 'noul',
        instructions: 'Is the customer reporting a reproducible product defect?',
        trueDesc: 'Broken functionality, crash, or regression.',
        falseDesc: 'Feature request, pricing question, or user preference.',
        choicePairs: [],
        scoreLevels: [],
      },
      {
        id: 'owner_team',
        type: 'choice',
        instructions: 'Which team should handle this ticket?',
        trueDesc: '',
        falseDesc: '',
        choicePairs: [
          { key: 'billing', description: 'Invoices, refunds, or subscription charges.' },
          { key: 'engineering', description: 'Browser bugs, crashes, or export regressions.' },
          { key: 'other', description: 'General inquiry outside billing or engineering.' },
        ],
        scoreLevels: [],
      },
      {
        id: 'churn_urgency',
        type: 'score',
        instructions: 'Rate churn urgency on the rubric below.',
        trueDesc: '',
        falseDesc: '',
        choicePairs: [],
        scoreLevels: [
          'No churn signal',
          'Mild frustration',
          'Time-sensitive business blocker',
          'Explicit vendor switch threat',
        ],
      },
    ],
  },
];

function toQuestionSpecs(questions: EditableQuestion[]): DecisionQuestionSpec[] {
  return questions.map((q) => {
    if (q.type === 'noul') {
      const hasCrit = q.trueDesc.trim() && q.falseDesc.trim();
      return {
        id: q.id,
        type: 'noul',
        instructions: q.instructions,
        ...(hasCrit
          ? { criteria: { true_description: q.trueDesc.trim(), false_description: q.falseDesc.trim() } }
          : {}),
      };
    }
    if (q.type === 'choice') {
      const criteria: Record<string, string> = {};
      for (const pair of q.choicePairs) {
        if (pair.key.trim()) criteria[pair.key.trim()] = pair.description.trim();
      }
      return { id: q.id, type: 'choice', instructions: q.instructions, criteria };
    }
    return {
      id: q.id,
      type: 'score',
      instructions: q.instructions,
      criteria: q.scoreLevels.map((l) => l.trim()).filter(Boolean),
    };
  });
}

function formatDecisionTypeLabel(t: 'noul' | 'choice' | 'score'): string {
  if (t === 'noul') return 'Yes / No';
  if (t === 'choice') return 'Choice';
  return 'Score';
}

export function DecisionModelView() {
  const [inputText, setInputText] = useState(DECISION_PRESETS[0].input);
  const [questions, setQuestions] = useState<EditableQuestion[]>(DECISION_PRESETS[0].questions);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DecisionEvaluationResponse | null>(null);

  const loadPreset = (preset: DecisionPreset) => {
    setInputText(preset.input);
    setQuestions(preset.questions);
    setResult(null);
    setError(null);
  };

  const addQuestion = (type: 'noul' | 'choice' | 'score') => {
    const idx = questions.length + 1;
    const idPrefix = type === 'noul' ? 'yesno' : type;
    setQuestions((prev) => [
      ...prev,
      {
        id: `${idPrefix}_q_${idx}`,
        type,
        instructions:
          type === 'noul'
            ? 'Does the input satisfy the target condition?'
            : type === 'choice'
              ? 'Select the best matching category.'
              : 'Score quality or severity on this rubric.',
        trueDesc: 'Condition holds clearly.',
        falseDesc: 'Condition does not hold.',
        choicePairs:
          type === 'choice'
            ? [
                { key: 'option_a', description: 'First category' },
                { key: 'other', description: 'Fallback category' },
              ]
            : [],
        scoreLevels:
          type === 'score'
            ? ['Low / Weak', 'Moderate / Acceptable', 'High / Strong']
            : [],
      },
    ]);
  };

  const updateQuestion = (index: number, patch: Partial<EditableQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  };

  const removeQuestion = (index: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
  };

  const handleEvaluate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || questions.length === 0) {
      setError('Provide input text and at least one question.');
      return;
    }
    setError(null);
    setIsEvaluating(true);
    try {
      const res = await fetch('/api/decision/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: inputText.trim(),
          questions: toQuestionSpecs(questions),
        }),
      });
      const payload = (await res.json()) as DecisionEvaluationResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Decision evaluation failed (${res.status}).`);
      }
      setResult(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run decision evaluation.');
    } finally {
      setIsEvaluating(false);
    }
  };

  const renderAnswer = (ans: DecisionEvaluationAnswer) => {
    if (ans.type === 'noul') {
      const pct = Math.round((ans.noul ?? 0) * 100);
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-700 dark:text-zinc-200">
              P(yes) = {(ans.noul ?? 0).toFixed(3)} ({pct}%)
            </span>
            <span className="font-mono text-zinc-500 dark:text-zinc-400">
              confidence {(ans.confidence * 100).toFixed(1)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-[#1D4ED8] dark:bg-[#3B82F6] transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      );
    }

    if (ans.type === 'choice') {
      const entries = Object.entries(ans.probabilities ?? {}).sort(([, a], [, b]) => b - a);
      return (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#1D4ED8] dark:text-[#60A5FA] font-mono">
              Winner: {ans.choice}
            </span>
            <span className="font-mono text-zinc-500 dark:text-zinc-400">
              confidence {(ans.confidence * 100).toFixed(1)}%
            </span>
          </div>
          <div className="space-y-1">
            {entries.map(([key, prob]) => (
              <div key={key} className="flex items-center gap-2 text-xs">
                <span className="w-32 truncate font-mono text-zinc-600 dark:text-zinc-300">
                  {key}
                </span>
                <div className="flex-1 h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 dark:bg-emerald-500"
                    style={{ width: `${Math.round(prob * 100)}%` }}
                  />
                </div>
                <span className="w-12 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {(prob * 100).toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    const levels = Object.entries(ans.probabilities ?? {}).sort(([a], [b]) => Number(a) - Number(b));
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-zinc-900 dark:text-zinc-100 font-mono">
            Expected Score: {(ans.score ?? 0).toFixed(2)} / {Math.max(1, levels.length - 1)}
          </span>
          <span className="font-mono text-zinc-500 dark:text-zinc-400">
            confidence {(ans.confidence * 100).toFixed(1)}%
          </span>
        </div>
        <div className="space-y-1">
          {levels.map(([idxKey, prob]) => (
            <div key={idxKey} className="flex items-center gap-2 text-xs">
              <span className="w-44 truncate text-zinc-600 dark:text-zinc-300">
                [{idxKey}] {ans.legend?.[idxKey] ?? ''}
              </span>
              <div className="flex-1 h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-amber-600 dark:bg-amber-500"
                  style={{ width: `${Math.round(prob * 100)}%` }}
                />
              </div>
              <span className="w-12 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {(prob * 100).toFixed(1)}%
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Decision Model
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              Calibrated mission routing, automation gating, and multi-option candidate scoring.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
            <Scale className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <span>Calibrated scoring</span>
          </div>
        </div>

        {/* Presets */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {DECISION_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => loadPreset(preset)}
              className="text-left p-4 rounded-xl bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:border-[#1D4ED8]/50 dark:hover:border-[#3B82F6]/50 transition-colors cursor-pointer"
            >
              <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {preset.label}
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">{preset.description}</p>
            </button>
          ))}
        </div>

        <form onSubmit={handleEvaluate} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Input & Question Builder */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-3">
              <label
                htmlFor="decision-input"
                className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
              >
                Shared Context / Payload Input
              </label>
              <textarea
                id="decision-input"
                rows={4}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Paste any mission prompt, ticket, observation, or JSON payload..."
                className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Batched Decision Questions ({questions.length})
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['noul', 'choice', 'score'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => addQuestion(t)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                      {formatDecisionTypeLabel(t)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {questions.map((q, idx) => (
                  <div
                    key={`${q.id}_${idx}`}
                    className="p-3.5 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                        <span className="text-xs font-mono font-semibold uppercase text-[#1D4ED8] dark:text-[#60A5FA] shrink-0">
                          {formatDecisionTypeLabel(q.type)}
                        </span>
                        <input
                          type="text"
                          value={q.id}
                          onChange={(e) => updateQuestion(idx, { id: e.target.value })}
                          aria-label={`Question ${idx + 1} ID`}
                          className="w-full sm:w-52 min-w-0 px-2.5 py-1 text-xs font-mono bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 rounded text-zinc-900 dark:text-zinc-100"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeQuestion(idx)}
                        aria-label={`Remove question ${q.id}`}
                        className="p-1 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <textarea
                      rows={2}
                      value={q.instructions}
                      onChange={(e) => updateQuestion(idx, { instructions: e.target.value })}
                      placeholder="Question instructions..."
                      aria-label={`Question ${idx + 1} instructions`}
                      className="w-full px-2.5 py-1.5 text-xs leading-relaxed bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 rounded text-zinc-900 dark:text-zinc-100 resize-y"
                    />

                    {q.type === 'choice' && (
                      <div className="space-y-2">
                        {q.choicePairs.map((pair, pIdx) => (
                          <div key={pIdx} className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <input
                              type="text"
                              value={pair.key}
                              onChange={(e) => {
                                const next = [...q.choicePairs];
                                next[pIdx] = { ...next[pIdx], key: e.target.value };
                                updateQuestion(idx, { choicePairs: next });
                              }}
                              placeholder="option_key"
                              className="w-full sm:w-40 min-w-0 px-2 py-1 text-xs font-mono bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 rounded text-zinc-900 dark:text-zinc-100"
                            />
                            <input
                              type="text"
                              value={pair.description}
                              onChange={(e) => {
                                const next = [...q.choicePairs];
                                next[pIdx] = { ...next[pIdx], description: e.target.value };
                                updateQuestion(idx, { choicePairs: next });
                              }}
                              placeholder="Option description"
                              className="flex-1 min-w-0 px-2 py-1 text-xs bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 rounded text-zinc-900 dark:text-zinc-100"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {q.type === 'score' && (
                      <div className="space-y-1.5">
                        {q.scoreLevels.map((lvl, lIdx) => (
                          <div key={lIdx} className="flex items-center gap-2">
                            <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400 w-7 shrink-0">[{lIdx}]</span>
                            <input
                              type="text"
                              value={lvl}
                              onChange={(e) => {
                                const next = [...q.scoreLevels];
                                next[lIdx] = e.target.value;
                                updateQuestion(idx, { scoreLevels: next });
                              }}
                              className="flex-1 min-w-0 px-2 py-1 text-xs bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 rounded text-zinc-900 dark:text-zinc-100"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={isEvaluating || questions.length === 0}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {isEvaluating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    Evaluating Decision…
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    Run Decision Evaluation
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Results Column */}
          <div className="lg:col-span-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-3 text-xs text-red-800 dark:text-red-200"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <p className="leading-relaxed break-words">{error}</p>
              </div>
            )}

            <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-100 dark:border-zinc-800">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Calibrated Decision Output
                </h2>
                {result && (
                  <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {result.durationMs}ms
                    {result.estimatedInputTokens
                      ? ` · ~${result.estimatedInputTokens.toLocaleString('en-IN')} in`
                      : ''}
                    {result.costInr !== undefined ? ` · ${formatInrAmount(result.costInr)}` : ''}
                  </span>
                )}
              </div>

              {!result ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed py-6 text-center">
                  Run an evaluation on the left to inspect calibrated probabilities, choice rankings, and rubric confidence scores.
                </p>
              ) : (
                <div className="space-y-4">
                  {result.answers.map((ans) => (
                    <div
                      key={ans.id}
                      className="p-3.5 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 break-all">
                          {ans.id}
                        </span>
                        <span className="font-mono uppercase text-xs text-zinc-500 dark:text-zinc-400 shrink-0">
                          {formatDecisionTypeLabel(ans.type)}
                        </span>
                      </div>
                      {renderAnswer(ans)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
