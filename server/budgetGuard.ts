import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DEFAULT_BUDGET_INR,
  DEFAULT_OPENROUTER_BUDGET_USD,
  DEFAULT_USD_TO_INR,
  estimateInrCost,
  estimateOpenRouterUsdCost,
  shouldBlockForBudget,
  shouldBlockForOpenRouterBudget,
} from '../src/lib/budgetMath.ts';
import type { BudgetConfigState } from '../src/lib/types.ts';

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const BUDGET_FILE_PATH = IS_SERVERLESS
  ? path.join(os.tmpdir(), '.kova-budget.json')
  : path.resolve(process.cwd(), '.kova-budget.json');
let memoryBudgetCache: PersistedBudgetData | null = null;

interface PersistedBudgetData {
  maxInr: number;
  spentInr: number;
  hardStopEnabled: boolean;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalThoughtTokens: number;
  requestCount: number;
  usdToInr: number;
  openrouterMaxUsd: number;
  openrouterSpentUsd: number;
  openrouterRequests: number;
  updatedAt: string;
}

function getDefaultOpenRouterCapUsd(): number {
  const raw = process.env.OPENROUTER_MAX_USD;
  if (raw === undefined || raw === '') return DEFAULT_OPENROUTER_BUDGET_USD;
  return Number(sanitizeNumber(raw, DEFAULT_OPENROUTER_BUDGET_USD, 0, 10_000).toFixed(2));
}

function defaultPersistedBudget(): PersistedBudgetData {
  return {
    maxInr: DEFAULT_BUDGET_INR,
    spentInr: 0,
    hardStopEnabled: true,
    totalPromptTokens: 0,
    totalOutputTokens: 0,
    totalThoughtTokens: 0,
    requestCount: 0,
    usdToInr: DEFAULT_USD_TO_INR,
    openrouterMaxUsd: getDefaultOpenRouterCapUsd(),
    openrouterSpentUsd: 0,
    openrouterRequests: 0,
    updatedAt: new Date().toISOString(),
  };
}

function sanitizeNumber(value: unknown, fallback: number, min = 0, max = 1_000_000_000): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function readPersistedBudget(): PersistedBudgetData {
  try {
    if (!fs.existsSync(BUDGET_FILE_PATH)) {
      const initial = memoryBudgetCache ?? defaultPersistedBudget();
      writePersistedBudget(initial);
      return initial;
    }
    const raw = fs.readFileSync(BUDGET_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedBudgetData>;
    const defaults = defaultPersistedBudget();
    const hydrated: PersistedBudgetData = {
      maxInr: Number(sanitizeNumber(parsed.maxInr, defaults.maxInr, 0, 1_000_000).toFixed(2)),
      spentInr: Number(sanitizeNumber(parsed.spentInr, 0, 0, 10_000_000).toFixed(6)),
      hardStopEnabled:
        typeof parsed.hardStopEnabled === 'boolean'
          ? parsed.hardStopEnabled
          : defaults.hardStopEnabled,
      totalPromptTokens: Math.round(sanitizeNumber(parsed.totalPromptTokens, 0)),
      totalOutputTokens: Math.round(sanitizeNumber(parsed.totalOutputTokens, 0)),
      totalThoughtTokens: Math.round(sanitizeNumber(parsed.totalThoughtTokens, 0)),
      requestCount: Math.round(sanitizeNumber(parsed.requestCount, 0)),
      usdToInr: sanitizeNumber(parsed.usdToInr, defaults.usdToInr, 1, 1000),
      openrouterMaxUsd: Number(
        sanitizeNumber(parsed.openrouterMaxUsd, defaults.openrouterMaxUsd, 0, 10_000).toFixed(2),
      ),
      openrouterSpentUsd: Number(
        sanitizeNumber(parsed.openrouterSpentUsd, 0, 0, 100_000).toFixed(6),
      ),
      openrouterRequests: Math.round(sanitizeNumber(parsed.openrouterRequests, 0)),
      updatedAt:
        typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
          ? parsed.updatedAt
          : defaults.updatedAt,
    };
    memoryBudgetCache = hydrated;
    return hydrated;
  } catch {
    return memoryBudgetCache ?? defaultPersistedBudget();
  }
}

function writePersistedBudget(data: PersistedBudgetData): void {
  memoryBudgetCache = data;
  try {
    fs.writeFileSync(BUDGET_FILE_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error('[Kova BudgetGuard] Failed to persist budget file:', err);
  }
}

function toPublicBudgetState(data: PersistedBudgetData): BudgetConfigState {
  return {
    ...data,
    locked: shouldBlockForBudget(data),
    openrouterLocked: shouldBlockForOpenRouterBudget({
      maxUsd: data.openrouterMaxUsd,
      spentUsd: data.openrouterSpentUsd,
      hardStopEnabled: data.hardStopEnabled,
      isFreeModel: false,
    }),
  };
}

export function getBudgetState(): BudgetConfigState {
  return toPublicBudgetState(readPersistedBudget());
}

export function updateBudgetSettings(input: {
  maxInr?: number;
  hardStopEnabled?: boolean;
  openrouterMaxUsd?: number;
}): BudgetConfigState {
  const current = readPersistedBudget();
  const next: PersistedBudgetData = {
    ...current,
    maxInr:
      input.maxInr !== undefined
        ? Number(sanitizeNumber(input.maxInr, current.maxInr, 0, 1_000_000).toFixed(2))
        : current.maxInr,
    hardStopEnabled:
      typeof input.hardStopEnabled === 'boolean'
        ? input.hardStopEnabled
        : current.hardStopEnabled,
    openrouterMaxUsd:
      input.openrouterMaxUsd !== undefined
        ? Number(sanitizeNumber(input.openrouterMaxUsd, current.openrouterMaxUsd, 0, 10_000).toFixed(2))
        : current.openrouterMaxUsd,
    updatedAt: new Date().toISOString(),
  };
  writePersistedBudget(next);
  return toPublicBudgetState(next);
}

export function resetBudgetUsage(): BudgetConfigState {
  const current = readPersistedBudget();
  const next: PersistedBudgetData = {
    ...current,
    spentInr: 0,
    totalPromptTokens: 0,
    totalOutputTokens: 0,
    totalThoughtTokens: 0,
    requestCount: 0,
    openrouterSpentUsd: 0,
    openrouterRequests: 0,
    updatedAt: new Date().toISOString(),
  };
  writePersistedBudget(next);
  return toPublicBudgetState(next);
}

export function assertWithinBudget(): void {
  const state = readPersistedBudget();
  if (shouldBlockForBudget(state)) {
    throw new Error(
      `BUDGET_LIMIT_REACHED: Tracked spend ₹${state.spentInr.toFixed(2)} has reached the ₹${state.maxInr.toLocaleString('en-IN')} hard cap. All Gemini API calls are blocked to prevent extra charges.`,
    );
  }
}

export function assertWithinOpenRouterBudget(options?: {
  isFreeModel?: boolean;
  overrideMaxUsd?: number;
}): void {
  const state = readPersistedBudget();
  const maxUsd =
    typeof options?.overrideMaxUsd === 'number' &&
    Number.isFinite(options.overrideMaxUsd) &&
    options.overrideMaxUsd >= 0
      ? Math.min(options.overrideMaxUsd, state.openrouterMaxUsd)
      : state.openrouterMaxUsd;
  if (
    shouldBlockForOpenRouterBudget({
      maxUsd,
      spentUsd: state.openrouterSpentUsd,
      hardStopEnabled: state.hardStopEnabled,
      isFreeModel: options?.isFreeModel,
    })
  ) {
    throw new Error(
      `BUDGET_LIMIT_REACHED: OpenRouter tracked spend $${state.openrouterSpentUsd.toFixed(4)} has reached the $${maxUsd.toFixed(2)} hard cap. Switch to a :free OpenRouter model or adjust the cap.`,
    );
  }
}

export function recordOpenRouterUsage(params: {
  model: string;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens?: number;
  inputPricePerToken?: number;
  outputPricePerToken?: number;
  actualCostUsd?: number;
}): BudgetConfigState & { lastCostUsd: number; lastCostInr: number } {
  const current = readPersistedBudget();
  const promptTokens = Math.max(0, Math.round(Number(params.promptTokens) || 0));
  const completionTokens = Math.max(0, Math.round(Number(params.completionTokens) || 0));
  const reasoningTokens = Math.max(0, Math.round(Number(params.reasoningTokens) || 0));
  const costUsd = estimateOpenRouterUsdCost({
    promptTokens,
    completionTokens,
    reasoningTokens,
    inputPricePerToken: params.inputPricePerToken,
    outputPricePerToken: params.outputPricePerToken,
    actualCostUsd: params.actualCostUsd,
  });
  const costInr = Number((costUsd * current.usdToInr).toFixed(6));

  const next: PersistedBudgetData = {
    ...current,
    spentInr: Number((current.spentInr + costInr).toFixed(6)),
    openrouterSpentUsd: Number((current.openrouterSpentUsd + costUsd).toFixed(6)),
    totalPromptTokens: current.totalPromptTokens + promptTokens,
    totalOutputTokens: current.totalOutputTokens + completionTokens,
    totalThoughtTokens: current.totalThoughtTokens + reasoningTokens,
    requestCount: current.requestCount + 1,
    openrouterRequests: current.openrouterRequests + 1,
    updatedAt: new Date().toISOString(),
  };
  writePersistedBudget(next);
  return {
    ...toPublicBudgetState(next),
    lastCostUsd: costUsd,
    lastCostInr: costInr,
  };
}

export function recordGeminiUsage(params: {
  model: string;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens?: number;
}): BudgetConfigState & { lastCostInr: number } {
  const current = readPersistedBudget();
  const promptTokens = Math.max(0, Math.round(Number(params.promptTokens) || 0));
  const outputTokens = Math.max(0, Math.round(Number(params.outputTokens) || 0));
  const thoughtTokens = Math.max(0, Math.round(Number(params.thoughtTokens) || 0));
  const costInr = estimateInrCost({
    model: params.model,
    promptTokens,
    outputTokens,
    thoughtTokens,
    usdToInr: current.usdToInr,
  });

  const next: PersistedBudgetData = {
    ...current,
    spentInr: Number((current.spentInr + costInr).toFixed(6)),
    totalPromptTokens: current.totalPromptTokens + promptTokens,
    totalOutputTokens: current.totalOutputTokens + outputTokens,
    totalThoughtTokens: current.totalThoughtTokens + thoughtTokens,
    requestCount: current.requestCount + 1,
    updatedAt: new Date().toISOString(),
  };
  writePersistedBudget(next);
  return {
    ...toPublicBudgetState(next),
    lastCostInr: costInr,
  };
}
