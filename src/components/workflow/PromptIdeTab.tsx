import React, { useMemo, useState } from 'react';
import { Check, Copy, Play, Sparkles } from 'lucide-react';
import {
  extractTemplateVariables,
  resolveWorkflowTemplate,
  type PromptIdeState,
  type PromptIdeVariant,
} from '../../lib/workflowEngine.ts';

export interface PromptEvalResult {
  text: string;
  durationMs: number;
  promptTokens: number;
  outputTokens: number;
  engineLabel: string;
  error?: string;
}

interface PromptIdeTabProps {
  state: PromptIdeState;
  activeEngineLabel: string;
  onChangeState: (next: PromptIdeState) => void;
  onExecutePrompt: (params: {
    systemPrompt: string;
    userPrompt: string;
    temperature: number;
    maxTokens: number;
    engineOverride: 'auto' | 'local' | 'cloud';
  }) => Promise<PromptEvalResult>;
}

export const PromptIdeTab: React.FC<PromptIdeTabProps> = ({
  state,
  activeEngineLabel,
  onChangeState,
  onExecutePrompt,
}) => {
  const [runningA, setRunningA] = useState(false);
  const [runningB, setRunningB] = useState(false);
  const [resultA, setResultA] = useState<PromptEvalResult | null>(null);
  const [resultB, setResultB] = useState<PromptEvalResult | null>(null);
  const [copiedSide, setCopiedSide] = useState<'A' | 'B' | null>(null);

  // Auto-detect all {{variable}} placeholders across both variants
  const detectedVars = useMemo(() => {
    const combined = [
      state.variantA.systemPrompt,
      state.variantA.userPrompt,
      state.variantB.systemPrompt,
      state.variantB.userPrompt,
    ].join('\n');
    return extractTemplateVariables(combined);
  }, [state.variantA, state.variantB]);

  const updateVariant = (side: 'A' | 'B', patch: Partial<PromptIdeVariant>) => {
    if (side === 'A') {
      onChangeState({ ...state, variantA: { ...state.variantA, ...patch } });
    } else {
      onChangeState({ ...state, variantB: { ...state.variantB, ...patch } });
    }
  };

  const runVariant = async (side: 'A' | 'B') => {
    const variant = side === 'A' ? state.variantA : state.variantB;
    const pool = { start: state.variables };
    const resolvedSystem = resolveWorkflowTemplate(variant.systemPrompt, pool);
    const resolvedUser = resolveWorkflowTemplate(variant.userPrompt, pool);

    if (side === 'A') setRunningA(true);
    else setRunningB(true);

    try {
      const res = await onExecutePrompt({
        systemPrompt: resolvedSystem,
        userPrompt: resolvedUser,
        temperature: variant.temperature,
        maxTokens: variant.maxTokens,
        engineOverride: variant.engine,
      });
      if (side === 'A') setResultA(res);
      else setResultB(res);
    } catch (err) {
      const fail: PromptEvalResult = {
        text: '',
        durationMs: 0,
        promptTokens: 0,
        outputTokens: 0,
        engineLabel: activeEngineLabel,
        error: err instanceof Error ? err.message : 'Prompt run failed.',
      };
      if (side === 'A') setResultA(fail);
      else setResultB(fail);
    } finally {
      if (side === 'A') setRunningA(false);
      else setRunningB(false);
    }
  };

  const runBoth = async () => {
    await Promise.all([runVariant('A'), runVariant('B')]);
  };

  const copyResult = async (side: 'A' | 'B', text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSide(side);
      setTimeout(() => setCopiedSide(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const renderVariantCard = (
    variant: PromptIdeVariant,
    running: boolean,
    result: PromptEvalResult | null,
  ) => {
    const side = variant.id;
    const wordCount = result?.text ? result.text.trim().split(/\s+/).filter(Boolean).length : 0;

    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <input
              type="text"
              aria-label={`Variant ${side} label`}
              value={variant.label}
              onChange={(e) => updateVariant(side, { label: e.target.value })}
              className="text-sm font-semibold text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none focus:underline min-w-0"
            />
          </div>
          <button
            type="button"
            disabled={running}
            onClick={() => void runVariant(side)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-500 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? 'Running…' : `Run ${side}`}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor={`prompt-engine-${side}`}
              className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Engine
            </label>
            <select
              id={`prompt-engine-${side}`}
              value={variant.engine}
              onChange={(e) =>
                updateVariant(side, { engine: e.target.value as 'auto' | 'local' | 'cloud' })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="auto">Auto ({activeEngineLabel})</option>
              <option value="local">Local LLM (Ollama)</option>
              <option value="cloud">Gemini Cloud</option>
            </select>
          </div>
          <div>
            <label
              htmlFor={`prompt-temp-${side}`}
              className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1 font-mono tabular-nums"
            >
              Temperature: {variant.temperature.toFixed(2)}
            </label>
            <input
              id={`prompt-temp-${side}`}
              type="range"
              min={0}
              max={1.2}
              step={0.05}
              value={variant.temperature}
              onChange={(e) => updateVariant(side, { temperature: Number(e.target.value) })}
              className="w-full mt-1.5 accent-blue-600"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor={`prompt-sys-${side}`}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            System Prompt
          </label>
          <textarea
            id={`prompt-sys-${side}`}
            rows={3}
            value={variant.systemPrompt}
            onChange={(e) => updateVariant(side, { systemPrompt: e.target.value })}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
          />
        </div>

        <div>
          <label
            htmlFor={`prompt-usr-${side}`}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            User Prompt (use &#123;&#123;variable&#125;&#125;)
          </label>
          <textarea
            id={`prompt-usr-${side}`}
            rows={4}
            value={variant.userPrompt}
            onChange={(e) => updateVariant(side, { userPrompt: e.target.value })}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
          />
        </div>

        {/* Output Pane */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex-1 flex flex-col space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span>
              {result
                ? result.error
                  ? 'Execution error'
                  : `${result.durationMs}ms · ${wordCount} words · ~${result.outputTokens} tok · ${result.engineLabel}`
                : 'Ready to evaluate'}
            </span>
            {result?.text && (
              <button
                type="button"
                onClick={() => void copyResult(side, result.text)}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 font-sans"
              >
                {copiedSide === side ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedSide === side ? 'Copied' : 'Copy'}
              </button>
            )}
          </div>

          <div
            className={`flex-1 min-h-[150px] max-h-[280px] overflow-y-auto rounded-lg border p-3 text-xs leading-relaxed whitespace-pre-wrap ${
              result?.error
                ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                : 'border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/60 text-slate-800 dark:text-slate-200'
            }`}
          >
            {running
              ? 'Generating response…'
              : result?.error
                ? result.error
                : result?.text || 'Run this variant to inspect response quality, speed, and token efficiency.'}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Auto-Detected Template Variables Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Prompt IDE & Side-by-Side Evaluator
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Auto-detects &#123;&#123;variables&#125;&#125; across both prompts and benchmarks Variant A vs Variant B on Local Ollama or Gemini Cloud.
            </p>
          </div>
          <button
            type="button"
            disabled={runningA || runningB}
            onClick={() => void runBoth()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {runningA || runningB ? 'Comparing Variants…' : 'Run Both & Compare'}
          </button>
        </div>

        {detectedVars.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            {detectedVars.map((varName) => (
              <div key={varName}>
                <label
                  htmlFor={`ide-var-${varName}`}
                  className="block text-[11px] font-mono font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  &#123;&#123;{varName}&#125;&#125;
                </label>
                <input
                  id={`ide-var-${varName}`}
                  type="text"
                  value={state.variables[varName] ?? ''}
                  onChange={(e) =>
                    onChangeState({
                      ...state,
                      variables: { ...state.variables, [varName]: e.target.value },
                    })
                  }
                  placeholder={`Value for ${varName}…`}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Side-by-Side Variant A vs Variant B */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {renderVariantCard(state.variantA, runningA, resultA)}
        {renderVariantCard(state.variantB, runningB, resultB)}
      </div>
    </div>
  );
};
