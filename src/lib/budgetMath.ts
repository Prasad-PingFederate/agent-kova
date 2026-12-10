export const DEFAULT_BUDGET_INR = 6000;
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

