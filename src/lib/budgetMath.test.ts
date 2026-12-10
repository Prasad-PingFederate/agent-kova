import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_BUDGET_INR,
  estimateCharsToTokens,
  estimateInrCost,
  formatInrAmount,
  shouldBlockForBudget,
} from './budgetMath.ts';

test('default budget cap is ₹6,000 INR', () => {
  assert.equal(DEFAULT_BUDGET_INR, 6000);
});

test('estimateInrCost uses conservative Pro rates and 0 output cost for decision model', () => {
  const proCost = estimateInrCost({
    model: 'gemini-4-hydrogen',
    promptTokens: 1_000_000,
    outputTokens: 500_000,
    thoughtTokens: 500_000,
    usdToInr: 87,
  });
  // (1M * $1.50 + 1M * $10.00) * 87 = $11.50 * 87 = 1000.5 INR
  assert.equal(proCost, 1000.5);

  const decisionCost = estimateInrCost({
    model: 'gemini-decision-1',
    promptTokens: 1_000_000,
    outputTokens: 0,
    thoughtTokens: 0,
    usdToInr: 87,
  });
  // 1M * $0.15 * 87 = 13.05 INR
  assert.equal(decisionCost, 13.05);
});

test('estimateCharsToTokens estimates conservatively', () => {
  assert.equal(estimateCharsToTokens(0), 0);
  assert.equal(estimateCharsToTokens(350), 100);
});

test('shouldBlockForBudget locks strictly at or above maxInr when hardStopEnabled', () => {
  assert.equal(shouldBlockForBudget({ maxInr: 6000, spentInr: 5999.99, hardStopEnabled: true }), false);
  assert.equal(shouldBlockForBudget({ maxInr: 6000, spentInr: 6000, hardStopEnabled: true }), true);
  assert.equal(shouldBlockForBudget({ maxInr: 6000, spentInr: 6500, hardStopEnabled: true }), true);
  assert.equal(shouldBlockForBudget({ maxInr: 0, spentInr: 0, hardStopEnabled: true }), true);
  assert.equal(shouldBlockForBudget({ maxInr: 6000, spentInr: 7000, hardStopEnabled: false }), false);
});

test('formatInrAmount formats micro-costs cleanly without rounding to zero', () => {
  assert.equal(formatInrAmount(0), '₹0.00');
  assert.equal(formatInrAmount(0.0042), '₹0.0042');
  assert.equal(formatInrAmount(0.245), '₹0.245');
  assert.equal(formatInrAmount(12.5), '₹12.50');
});
