export const DEFAULT_BUDGET_INR = 6000;
export const DEFAULT_OPENROUTER_BUDGET_USD = 5;
export const DEFAULT_USD_TO_INR = 87;

export interface ModelPricingRates {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

const CONSERVATIVE_PRO_RATES: ModelPricingRates = {
  inputUsdPer1M: 1.5,
  outputUsdPer1M: 10.0,
};

const LITE_MODEL_RATES: ModelPricingRates = {
  inputUsdPer1M: 0.15,
  outputUsdPer1M: 0.6,
};

const DECISION_MODEL_RATES: ModelPricingRates = {
  inputUsdPer1M: 0.15,
  outputUsdPer1M: 0,
};

export function resolveConservativeRates(model: string): ModelPricingRates {
  const normalized = model.trim().toLowerCase();
  if (normalized.includes('decision')) {
    return DECISION_MODEL_RATES;
  }
  if (normalized.includes('flash-lite')) {
    return LITE_MODEL_RATES;
  }
  return CONSERVATIVE_PRO_RATES;
}

export function estimateCharsToTokens(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.max(1, Math.ceil(chars / 3.5));
}

export function estimateInrCost(params: {
  model: string;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens?: number;
  usdToInr?: number;
}): number {
  const rates = resolveConservativeRates(params.model);
  const promptTokens = Math.max(0, Number(params.promptTokens) || 0);
  const outputTokens = Math.max(0, Number(params.outputTokens) || 0);
  const thoughtTokens = Math.max(0, Number(params.thoughtTokens) || 0);
  const fx =
    Number.isFinite(params.usdToInr) && (params.usdToInr ?? 0) > 0
      ? (params.usdToInr as number)
      : DEFAULT_USD_TO_INR;

  const inputUsd = (promptTokens / 1_000_000) * rates.inputUsdPer1M;
  const outputUsd = ((outputTokens + thoughtTokens) / 1_000_000) * rates.outputUsdPer1M;
  const inr = (inputUsd + outputUsd) * fx;

  if (!Number.isFinite(inr) || inr < 0) return 0;
  return Number(inr.toFixed(6));
}

export function shouldBlockForBudget(state: {
  maxInr: number;
  spentInr: number;
  hardStopEnabled: boolean;
}): boolean {
  if (!state.hardStopEnabled) return false;
  if (!Number.isFinite(state.maxInr) || state.maxInr <= 0) return true;
  if (!Number.isFinite(state.spentInr) || state.spentInr < 0) return false;
  return state.spentInr >= state.maxInr;
}

export function formatInrAmount(amountInr: number | undefined): string {
  const safe = Number(amountInr ?? 0);
  if (!Number.isFinite(safe) || safe <= 0) return '₹0.00';
  if (safe < 0.01) return `₹${safe.toFixed(4)}`;
  if (safe < 1) return `₹${safe.toFixed(3)}`;
  return `₹${safe.toFixed(2)}`;
}

/**
 * Checks whether an OpenRouter model pricing entry is completely zero-cost (`openrouter/free` or `:free`).
 */
export function isFreeOpenRouterPricing(
  inputPricePerToken: number | string | undefined,
  outputPricePerToken: number | string | undefined,
  modelId?: string,
  requestPriceUsd?: number | string,
): boolean {
  const reqRate = Number(requestPriceUsd ?? 0);
  if (Number.isFinite(reqRate) && reqRate > 0) return false;
  if (modelId && (/^openrouter\/free$/i.test(modelId.trim()) || /:free\b/i.test(modelId))) {
    return true;
  }
  const promptRate = Number(inputPricePerToken ?? 0);
  const outputRate = Number(outputPricePerToken ?? 0);
  if (Number.isFinite(promptRate) && Number.isFinite(outputRate)) {
    return promptRate === 0 && outputRate === 0;
  }
  return false;
}

/**
 * Computes exact USD cost for an OpenRouter turn from token usage & catalog pricing.
 */
export function estimateOpenRouterUsdCost(params: {
  promptTokens: number;
  completionTokens: number;
  reasoningTokens?: number;
  inputPricePerToken?: number;
  outputPricePerToken?: number;
  actualCostUsd?: number;
}): number {
  if (
    typeof params.actualCostUsd === 'number' &&
    Number.isFinite(params.actualCostUsd) &&
    params.actualCostUsd >= 0
  ) {
    return Number(params.actualCostUsd.toFixed(6));
  }
  const promptTokens = Math.max(0, Number(params.promptTokens) || 0);
  const completionTokens = Math.max(0, Number(params.completionTokens) || 0);
  const reasoningTokens = Math.max(0, Number(params.reasoningTokens) || 0);
  const inRate = Math.max(0, Number(params.inputPricePerToken) || 0);
  const outRate = Math.max(0, Number(params.outputPricePerToken) || 0);
  const usd = promptTokens * inRate + (completionTokens + reasoningTokens) * outRate;
  if (!Number.isFinite(usd) || usd < 0) return 0;
  return Number(usd.toFixed(6));
}

/**
 * Strict $5 USD (configurable) OpenRouter cap guard.
 * `:free` models remain runnable even when the paid dollar budget is exhausted.
 */
export function shouldBlockForOpenRouterBudget(state: {
  maxUsd: number;
  spentUsd: number;
  hardStopEnabled: boolean;
  isFreeModel?: boolean;
}): boolean {
  if (state.isFreeModel) return false;
  if (!state.hardStopEnabled) return false;
  if (!Number.isFinite(state.maxUsd) || state.maxUsd <= 0) return true;
  if (!Number.isFinite(state.spentUsd) || state.spentUsd < 0) return false;
  return state.spentUsd >= state.maxUsd;
}

export function formatUsdAmount(amountUsd: number | undefined): string {
  const safe = Number(amountUsd ?? 0);
  if (!Number.isFinite(safe) || safe <= 0) return '$0.00';
  if (safe < 0.01) return `$${safe.toFixed(4)}`;
  if (safe < 1) return `$${safe.toFixed(3)}`;
  return `$${safe.toFixed(2)}`;
}

