import test from 'node:test';
import assert from 'node:assert/strict';
import {
  differentiateAt,
  evaluateExpression,
  evaluateWithScope,
  integrateDefinite,
  solveEquationRoot,
  solveLinearSystem,
  solveQuadratic,
} from './safeMath.ts';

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

test('evaluates scientific notation, trig, combinatorics, and CODATA physics constants', () => {
  // Photon energy for 500 nm wavelength: h * c / 500e-9
  const photonJ = evaluateExpression('(h * c) / 500e-9');
  assert.ok(Math.abs(photonJ.value - 3.97289e-19) < 1e-23);

  // Escape velocity of Earth: sqrt(2 * g_grav * m_earth / r_earth)
  const vEsc = evaluateExpression('sqrt(2 * g_grav * m_earth / r_earth)');
  assert.ok(Math.abs(vEsc.value - 11185.7) < 2);

  // Trig & combinatorics
  assert.ok(Math.abs(evaluateExpression('sin(deg2rad(30))').value - 0.5) < 1e-12);
  assert.equal(evaluateExpression('ncr(10, 3)').value, 120);
  assert.equal(evaluateWithScope('0.5 * m * v^2', { m: 4, v: 3e2 }).value, 180_000);
});

test('solves nonlinear roots, definite integrals, derivatives, linear systems, and quadratics', () => {
  // Root of cos(x) - x = 0 near 0.739085...
  const rootRes = solveEquationRoot({ expression: 'cos(x) - x', min: 0, max: 1 });
  assert.ok(Math.abs(rootRes.root - 0.7390851332) < 1e-8);

  // Definite integral of x^2 from 0 to 3 = 9
  const intRes = integrateDefinite({ expression: 'x^2', a: 0, b: 3 });
  assert.ok(Math.abs(intRes.value - 9) < 1e-8);

  // Derivative of sin(x) at x = 0 is 1
  const derivRes = differentiateAt({ expression: 'sin(x)', x: 0 });
  assert.ok(Math.abs(derivRes.value - 1) < 1e-8);

  // 2x + y = 5, x - y = 1 => x=2, y=1
  const linRes = solveLinearSystem({
    matrix: [
      [2, 1],
      [1, -1],
    ],
    rhs: [5, 1],
  });
  assert.ok(Math.abs(linRes.solution[0] - 2) < 1e-10);
  assert.ok(Math.abs(linRes.solution[1] - 1) < 1e-10);

  // Complex quadratic x^2 + 2x + 5 = 0 => -1 +/- 2i
  const quad = solveQuadratic({ a: 1, b: 2, c: 5 });
  assert.equal(quad.type, 'complex_conjugate');
  assert.deepEqual(quad.roots, ['-1 + 2i', '-1 - 2i']);
});

test('rejects division by zero and code injection attempts', () => {
  assert.throws(() => evaluateExpression('10 / 0'), /Division by zero/);
  assert.throws(() => evaluateExpression('process.exit(1)'), /Unexpected|Unsupported|Unknown/);
  assert.throws(() => evaluateExpression('constructor("return 1")()'), /Unsupported|Unknown/);
  assert.throws(() => evaluateExpression(''), /cannot be empty/);
});
