/**
 * Safe, zero-eval recursive-descent mathematical & statistical evaluator.
 * Powers Kova's `sandbox_compute` tool with deterministic execution and zero code injection risk.
 */

type TokenType = 'NUMBER' | 'IDENT' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

const MAX_EXPRESSION_LENGTH = 500;

const ALLOWED_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const ALLOWED_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => {
    if (x < 0) throw new Error('Cannot compute square root of a negative number');
    return Math.sqrt(x);
  },
  abs: (x) => Math.abs(x),
  round: (x, decimals = 0) => {
    const factor = Math.pow(10, Math.min(Math.max(Math.trunc(decimals), 0), 10));
    return Math.round(x * factor) / factor;
  },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  pow: (a, b) => Math.pow(a, b),
  log: (x) => {
    if (x <= 0) throw new Error('Logarithm input must be positive');
    return Math.log10(x);
  },
  ln: (x) => {
    if (x <= 0) throw new Error('Natural logarithm input must be positive');
    return Math.log(x);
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
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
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

export function evaluateExpression(expression: string): ComputeResult {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new Error('Expression cannot be empty');
  }
  if (trimmed.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} characters`);
  }

  const tokens = tokenize(trimmed);
  const parser = new Parser(tokens);
  const value = parser.parse();
  const formatted = Number.isInteger(value)
    ? value.toLocaleString('en-US')
    : Number(value.toPrecision(10)).toString();

  return {
    expression: trimmed,
    value,
    formatted,
  };
}
