/**
 * Safe, zero-eval recursive-descent mathematical, physics, and numerical STEM solver engine.
 * Powers Kova's `sandbox_compute` and `stem_solve` tools with deterministic execution
 * and zero code-injection risk.
 */

type TokenType = 'NUMBER' | 'IDENT' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

const MAX_EXPRESSION_LENGTH = 800;

export const ALLOWED_CONSTANTS: Record<string, number> = {
  // Mathematical constants
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,

  // CODATA SI Physics & Astronomy Constants
  c: 299_792_458, // Speed of light in vacuum (m/s)
  g_grav: 6.67430e-11, // Newtonian constant of gravitation (m^3 kg^-1 s^-2)
  big_g: 6.67430e-11,
  g0: 9.80665, // Standard gravity (m/s^2)
  h: 6.62607015e-34, // Planck constant (J*s)
  hbar: 1.054571817e-34, // Reduced Planck constant (J*s)
  k_b: 1.380649e-23, // Boltzmann constant (J/K)
  q_e: 1.602176634e-19, // Elementary charge (C)
  ev: 1.602176634e-19, // Electron volt (J)
  m_e: 9.1093837015e-31, // Electron mass (kg)
  m_p: 1.67262192369e-27, // Proton mass (kg)
  m_n: 1.67492749804e-27, // Neutron mass (kg)
  n_a: 6.02214076e23, // Avogadro constant (mol^-1)
  r_gas: 8.314462618, // Molar gas constant (J mol^-1 K^-1)
  eps0: 8.8541878128e-12, // Vacuum electric permittivity (F/m)
  mu0: 1.25663706212e-6, // Vacuum magnetic permeability (N/A^2)
  sigma_sb: 5.670374419e-8, // Stefan-Boltzmann constant (W m^-2 K^-4)
  atm: 101_325, // Standard atmosphere (Pa)
  au: 1.495978707e11, // Astronomical unit (m)
  ly: 9.4607304725808e15, // Light-year (m)
  pc: 3.085677581491367e16, // Parsec (m)
  m_earth: 5.9722e24, // Earth mass (kg)
  r_earth: 6.371e6, // Earth mean radius (m)
  m_sun: 1.98847e30, // Solar mass (kg)
};

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 170) {
    throw new Error('Factorial input must be an integer between 0 and 170');
  }
  let acc = 1;
  for (let i = 2; i <= n; i++) acc *= i;
  return acc;
}

function gcdTwo(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

const ALLOWED_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => {
    if (x < 0) throw new Error('Cannot compute square root of a negative number');
    return Math.sqrt(x);
  },
  cbrt: (x) => Math.cbrt(x),
  abs: (x) => Math.abs(x),
  sign: (x) => Math.sign(x),
  round: (x, decimals = 0) => {
    const factor = Math.pow(10, Math.min(Math.max(Math.trunc(decimals), 0), 12));
    return Math.round(x * factor) / factor;
  },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  clamp: (x, lo, hi) => Math.min(Math.max(x, lo), hi),
  pow: (a, b) => Math.pow(a, b),
  exp: (x) => Math.exp(x),
  log: (x) => {
    if (x <= 0) throw new Error('Logarithm input must be positive');
    return Math.log10(x);
  },
  log2: (x) => {
    if (x <= 0) throw new Error('Logarithm input must be positive');
    return Math.log2(x);
  },
  ln: (x) => {
    if (x <= 0) throw new Error('Natural logarithm input must be positive');
    return Math.log(x);
  },
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => {
    if (x < -1 || x > 1) throw new Error('asin domain is [-1, 1]');
    return Math.asin(x);
  },
  acos: (x) => {
    if (x < -1 || x > 1) throw new Error('acos domain is [-1, 1]');
    return Math.acos(x);
  },
  atan: (x) => Math.atan(x),
  atan2: (y, x) => Math.atan2(y, x),
  sinh: (x) => Math.sinh(x),
  cosh: (x) => Math.cosh(x),
  tanh: (x) => Math.tanh(x),
  deg2rad: (deg) => (deg * Math.PI) / 180,
  rad2deg: (rad) => (rad * 180) / Math.PI,
  hypot: (...args) => Math.hypot(...args),
  fact: (n) => factorial(n),
  factorial: (n) => factorial(n),
  ncr: (n, r) => {
    if (!Number.isInteger(n) || !Number.isInteger(r) || n < 0 || r < 0 || r > n || n > 170) {
      throw new Error('ncr requires integers 0 <= r <= n <= 170');
    }
    const k = Math.min(r, n - r);
    let res = 1;
    for (let i = 1; i <= k; i++) {
      res = (res * (n - k + i)) / i;
    }
    return Math.round(res);
  },
  npr: (n, r) => {
    if (!Number.isInteger(n) || !Number.isInteger(r) || n < 0 || r < 0 || r > n || n > 170) {
      throw new Error('npr requires integers 0 <= r <= n <= 170');
    }
    let res = 1;
    for (let i = 0; i < r; i++) res *= n - i;
    return res;
  },
  gcd: (a, b) => gcdTwo(a, b),
  lcm: (a, b) => {
    const g = gcdTwo(a, b);
    return g === 0 ? 0 : Math.abs(Math.trunc(a) * Math.trunc(b)) / g;
  },
  min: (...args) => {
    if (args.length === 0) throw new Error('min requires at least one argument');
    return Math.min(...args);
  },
  max: (...args) => {
    if (args.length === 0) throw new Error('max requires at least one argument');
    return Math.max(...args);
  },
  sum: (...args) => args.reduce((acc, v) => acc + v, 0),
  avg: (...args) => {
    if (args.length === 0) throw new Error('avg requires at least one argument');
    return args.reduce((acc, v) => acc + v, 0) / args.length;
  },
  variance: (...args) => {
    if (args.length === 0) throw new Error('variance requires at least one argument');
    const mean = args.reduce((acc, v) => acc + v, 0) / args.length;
    return args.reduce((acc, v) => acc + (v - mean) ** 2, 0) / args.length;
  },
  stdev: (...args) => {
    if (args.length === 0) throw new Error('stdev requires at least one argument');
    const mean = args.reduce((acc, v) => acc + v, 0) / args.length;
    return Math.sqrt(args.reduce((acc, v) => acc + (v - mean) ** 2, 0) / args.length);
  },
  median: (...args) => {
    if (args.length === 0) throw new Error('median requires at least one argument');
    const sorted = [...args].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  },
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let num = '';
      let dotCount = 0;
      while (i < input.length && /[0-9._]/.test(input[i])) {
        if (input[i] === '_') {
          i++;
          continue;
        }
        if (input[i] === '.') {
          dotCount++;
          if (dotCount > 1) throw new Error(`Invalid number near "${num}."`);
        }
        num += input[i++];
      }
      if (num === '.') throw new Error('Unexpected decimal point');

      // Scientific notation support: e.g. 6.626e-34, 3e8, 1.5E+11
      if (i < input.length && (input[i] === 'e' || input[i] === 'E')) {
        const nextChar = input[i + 1];
        const afterSign = input[i + 2];
        const hasExponentDigits =
          (nextChar !== undefined && /[0-9]/.test(nextChar)) ||
          ((nextChar === '+' || nextChar === '-') &&
            afterSign !== undefined &&
            /[0-9]/.test(afterSign));
        if (hasExponentDigits) {
          num += input[i++]; // 'e' or 'E'
          if (input[i] === '+' || input[i] === '-') {
            num += input[i++];
          }
          while (i < input.length && /[0-9]/.test(input[i])) {
            num += input[i++];
          }
        }
      }

      tokens.push({ type: 'NUMBER', value: num });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      let ident = '';
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) {
        ident += input[i++];
      }
      tokens.push({ type: 'IDENT', value: ident.toLowerCase() });
      continue;
    }

    if ('+-*/^%'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ch });
      i++;
      continue;
    }

    throw new Error(`Unsupported character "${ch}" in expression`);
  }

  tokens.push({ type: 'EOF', value: '' });
  return tokens;
}

class Parser {
  private tokens: Token[];
  private scope: Record<string, number>;
  private pos = 0;

  constructor(tokens: Token[], scope: Record<string, number> = {}) {
    this.tokens = tokens;
    this.scope = scope;
  }

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    return this.tokens[this.pos++];
  }

  parse(): number {
    const result = this.parseAddSub();
    if (this.peek().type !== 'EOF') {
      throw new Error(`Unexpected token "${this.peek().value}"`);
    }
    if (!Number.isFinite(result)) {
      throw new Error('Expression evaluated to a non-finite number');
    }
    return result;
  }

  private parseAddSub(): number {
    let left = this.parseMulDiv();
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  private parseMulDiv(): number {
    let left = this.parsePower();
    while (
      this.peek().type === 'OP' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('Division by zero');
      }
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  private parsePower(): number {
    const base = this.parseUnary();
    if (this.peek().type === 'OP' && this.peek().value === '^') {
      this.consume();
      const exponent = this.parsePower();
      return Math.pow(base, exponent);
    }
    return base;
  }

  private parseUnary(): number {
    if (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const val = this.parseUnary();
      return op === '-' ? -val : val;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): number {
    const token = this.peek();

    if (token.type === 'NUMBER') {
      this.consume();
      return Number(token.value);
    }

    if (token.type === 'IDENT') {
      this.consume();
      const name = token.value;
      if (this.peek().type === 'LPAREN') {
        const fn = ALLOWED_FUNCTIONS[name];
        if (!fn) {
          throw new Error(`Unknown function "${name}"`);
        }
        this.consume(); // '('
        const args: number[] = [];
        if (this.peek().type !== 'RPAREN') {
          args.push(this.parseAddSub());
          while (this.peek().type === 'COMMA') {
            this.consume();
            args.push(this.parseAddSub());
          }
        }
        if (this.peek().type !== 'RPAREN') {
          throw new Error(`Missing closing parenthesis for function "${name}"`);
        }
        this.consume(); // ')'
        return fn(...args);
      }

      if (name in this.scope) {
        return this.scope[name];
      }
      if (name in ALLOWED_CONSTANTS) {
        return ALLOWED_CONSTANTS[name];
      }
      throw new Error(`Unknown identifier "${name}"`);
    }

    if (token.type === 'LPAREN') {
      this.consume();
      const val = this.parseAddSub();
      if (this.peek().type !== 'RPAREN') {
        throw new Error('Missing closing parenthesis');
      }
      this.consume();
      return val;
    }

    throw new Error(`Unexpected token "${token.value || token.type}"`);
  }
}

export interface ComputeResult {
  expression: string;
  value: number;
  formatted: string;
}

export function formatNumericResult(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e12 || abs < 1e-6) {
    return value.toExponential(8).replace(/\.?0+e/, 'e');
  }
  if (Number.isInteger(value)) {
    return value.toLocaleString('en-US');
  }
  return Number(value.toPrecision(10)).toString();
}

export function evaluateWithScope(
  expression: string,
  scope: Record<string, number> = {},
): ComputeResult {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new Error('Expression cannot be empty');
  }
  if (trimmed.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} characters`);
  }

  const normalizedScope: Record<string, number> = {};
  for (const [k, v] of Object.entries(scope)) {
    if (!Number.isFinite(v)) {
      throw new Error(`Scope variable "${k}" must be finite`);
    }
    normalizedScope[k.toLowerCase()] = v;
  }

  const tokens = tokenize(trimmed);
  const parser = new Parser(tokens, normalizedScope);
  const value = parser.parse();

  return {
    expression: trimmed,
    value,
    formatted: formatNumericResult(value),
  };
}

export function evaluateExpression(expression: string): ComputeResult {
  return evaluateWithScope(expression, {});
}

/**
 * Deterministic root finder for f(variable) = 0 using bracketed bisection + secant/Newton refinement.
 */
export function solveEquationRoot(params: {
  expression: string;
  variable?: string;
  min: number;
  max: number;
  tolerance?: number;
}): { root: number; residual: number; iterations: number; formatted: string } {
  const varName = (params.variable || 'x').trim().toLowerCase() || 'x';
  const tol = Math.max(1e-13, params.tolerance ?? 1e-11);
  let a = params.min;
  let b = params.max;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) {
    throw new Error('Root bracket requires finite min < max');
  }

  const tokens = tokenize(params.expression.trim());
  const f = (val: number) => new Parser(tokens, { [varName]: val }).parse();

  let fa = f(a);
  let fb = f(b);

  // If endpoints don't bracket a sign change, scan 200 subintervals to locate a bracket automatically
  if (fa * fb > 0) {
    const samples = 200;
    const step = (b - a) / samples;
    let prevX = a;
    let prevF = fa;
    let found = false;
    for (let i = 1; i <= samples; i++) {
      const curX = i === samples ? b : a + i * step;
      const curF = f(curX);
      if (Math.abs(curF) <= tol) {
        return {
          root: curX,
          residual: curF,
          iterations: i,
          formatted: formatNumericResult(curX),
        };
      }
      if (prevF * curF <= 0) {
        a = prevX;
        b = curX;
        fa = prevF;
        fb = curF;
        found = true;
        break;
      }
      prevX = curX;
      prevF = curF;
    }
    if (!found) {
      throw new Error(`No sign change found for "${params.expression}" in [${params.min}, ${params.max}]`);
    }
  }

  if (Math.abs(fa) <= tol) {
    return { root: a, residual: fa, iterations: 0, formatted: formatNumericResult(a) };
  }
  if (Math.abs(fb) <= tol) {
    return { root: b, residual: fb, iterations: 0, formatted: formatNumericResult(b) };
  }

  let iterations = 0;
  let mid = (a + b) / 2;
  let fMid = f(mid);

  for (let i = 1; i <= 100; i++) {
    iterations = i;
    // Try secant step inside bracket, fall back to bisection if outside
    let next = Math.abs(fb - fa) > 1e-15 ? b - (fb * (b - a)) / (fb - fa) : (a + b) / 2;
    if (!Number.isFinite(next) || next <= a + (b - a) * 0.05 || next >= b - (b - a) * 0.05) {
      next = (a + b) / 2;
    }
    mid = next;
    fMid = f(mid);

    if (Math.abs(fMid) <= tol || Math.abs(b - a) <= tol) {
      break;
    }
    if (fa * fMid <= 0) {
      b = mid;
      fb = fMid;
    } else {
      a = mid;
      fa = fMid;
    }
  }

  return {
    root: mid,
    residual: fMid,
    iterations,
    formatted: formatNumericResult(mid),
  };
}

/**
 * Deterministic definite integration via Composite Simpson's rule.
 */
export function integrateDefinite(params: {
  expression: string;
  variable?: string;
  a: number;
  b: number;
  steps?: number;
}): { value: number; formatted: string; steps: number } {
  const varName = (params.variable || 'x').trim().toLowerCase() || 'x';
  const { a, b } = params;
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    throw new Error('Integration bounds a and b must be finite numbers');
  }
  if (a === b) return { value: 0, formatted: '0', steps: 0 };

  let n = Math.min(Math.max(Math.trunc(params.steps ?? 400), 20), 4000);
  if (n % 2 !== 0) n += 1;

  const tokens = tokenize(params.expression.trim());
  const f = (val: number) => new Parser(tokens, { [varName]: val }).parse();

  const h = (b - a) / n;
  let sum = f(a) + f(b);
  for (let i = 1; i < n; i++) {
    const x = a + i * h;
    sum += (i % 2 === 0 ? 2 : 4) * f(x);
  }
  const value = (sum * h) / 3;
  if (!Number.isFinite(value)) {
    throw new Error('Definite integral evaluated to a non-finite number');
  }
  return {
    value,
    formatted: formatNumericResult(value),
    steps: n,
  };
}

/**
 * High-accuracy 5-point stencil numerical derivative at x.
 */
export function differentiateAt(params: {
  expression: string;
  variable?: string;
  x: number;
}): { value: number; formatted: string } {
  const varName = (params.variable || 'x').trim().toLowerCase() || 'x';
  const { x } = params;
  if (!Number.isFinite(x)) {
    throw new Error('Differentiation point x must be finite');
  }
  const tokens = tokenize(params.expression.trim());
  const f = (val: number) => new Parser(tokens, { [varName]: val }).parse();

  const h = Math.max(1e-6, Math.abs(x) * 1e-5);
  const value =
    (-f(x + 2 * h) + 8 * f(x + h) - 8 * f(x - h) + f(x - 2 * h)) / (12 * h);
  if (!Number.isFinite(value)) {
    throw new Error('Derivative evaluated to a non-finite number');
  }
  return {
    value,
    formatted: formatNumericResult(value),
  };
}

/**
 * Solves A * x = b using Gaussian elimination with partial pivoting (up to 10x10).
 */
export function solveLinearSystem(params: {
  matrix: number[][];
  rhs: number[];
}): { solution: number[]; formatted: string[] } {
  const n = params.matrix.length;
  if (n === 0 || n > 10) {
    throw new Error('Linear system dimension must be between 1 and 10');
  }
  if (params.rhs.length !== n) {
    throw new Error('RHS vector length must match matrix row count');
  }
  const aug = params.matrix.map((row, r) => {
    if (!Array.isArray(row) || row.length !== n) {
      throw new Error(`Matrix row ${r} must have length ${n}`);
    }
    return [...row.map(Number), Number(params.rhs[r])];
  });

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > maxVal) {
        maxVal = Math.abs(aug[r][col]);
        pivotRow = r;
      }
    }
    if (!Number.isFinite(maxVal) || maxVal < 1e-12) {
      throw new Error('Matrix is singular or nearly singular');
    }
    if (pivotRow !== col) {
      [aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]];
    }
    for (let r = col + 1; r < n; r++) {
      const factor = aug[r][col] / aug[col][col];
      for (let c = col; c <= n; c++) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  const solution = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = aug[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= aug[r][c] * solution[c];
    }
    solution[r] = sum / aug[r][r];
  }

  return {
    solution,
    formatted: solution.map((v) => formatNumericResult(v)),
  };
}

/**
 * Exact quadratic solver for a*x^2 + b*x + c = 0 (real and complex roots).
 */
export function solveQuadratic(params: { a: number; b: number; c: number }): {
  discriminant: number;
  type: 'two_real' | 'double_real' | 'complex_conjugate';
  roots: string[];
} {
  const { a, b, c } = params;
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || a === 0) {
    throw new Error('Quadratic solver requires finite coefficients with a != 0');
  }
  const disc = b * b - 4 * a * c;
  if (Math.abs(disc) < 1e-14) {
    const r = -b / (2 * a);
    return { discriminant: 0, type: 'double_real', roots: [formatNumericResult(r)] };
  }
  if (disc > 0) {
    const sqrtD = Math.sqrt(disc);
    const r1 = (-b + sqrtD) / (2 * a);
    const r2 = (-b - sqrtD) / (2 * a);
    return {
      discriminant: disc,
      type: 'two_real',
      roots: [formatNumericResult(r1), formatNumericResult(r2)],
    };
  }
  const realPart = formatNumericResult(-b / (2 * a));
  const imagPart = formatNumericResult(Math.sqrt(-disc) / Math.abs(2 * a));
  return {
    discriminant: disc,
    type: 'complex_conjugate',
    roots: [`${realPart} + ${imagPart}i`, `${realPart} - ${imagPart}i`],
  };
}
