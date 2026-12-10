import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression } from './safeMath';

test('evaluates standard arithmetic with operator precedence', () => {
  assert.equal(evaluateExpression('2 + 3 * 4').value, 14);
  assert.equal(evaluateExpression('(2 + 3) * 4').value, 20);
  assert.equal(evaluateExpression('2 ^ 3 ^ 2').value, 512);
  assert.equal(evaluateExpression('-10 + 25 / 5').value, -5);
});

test('evaluates statistical and financial formulas accurately', () => {
  const monthlyInputCost = evaluateExpression('(25000 * 12000 / 1000000) * 0.25');
  assert.equal(monthlyInputCost.value, 75);
  assert.equal(evaluateExpression('avg(10, 20, 30, 40)').value, 25);
  assert.equal(evaluateExpression('median(10, 50, 20, 40)').value, 30);
  assert.equal(evaluateExpression('round(sqrt(2), 4)').value, 1.4142);
});

test('rejects division by zero and code injection attempts', () => {
  assert.throws(() => evaluateExpression('10 / 0'), /Division by zero/);
  assert.throws(() => evaluateExpression('process.exit(1)'), /Unexpected|Unsupported|Unknown/);
  assert.throws(() => evaluateExpression('constructor("return 1")()'), /Unsupported|Unknown/);
  assert.throws(() => evaluateExpression(''), /cannot be empty/);
});
