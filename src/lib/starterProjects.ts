import type { CodeProject } from './types';

export function createStarterCodeProjects(): CodeProject[] {
  const now = new Date().toISOString();

  const rateLimiterFiles = [
    {
      path: 'src/rateLimiter.ts',
      language: 'typescript',
      content: `export interface RateLimiterOptions {
  capacity: number;
  refillPerSecond: number;
}

export interface ConsumeResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

interface BucketState {
  tokens: number;
  lastRefillMs: number;
}

export class TokenBucketLimiter {
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private readonly buckets = new Map<string, BucketState>();

  constructor(options: RateLimiterOptions) {
    if (options.capacity <= 0 || options.refillPerSecond <= 0) {
      throw new Error('capacity and refillPerSecond must be positive numbers');
    }
    this.capacity = options.capacity;
    this.refillPerSecond = options.refillPerSecond;
  }

  consume(key: string, cost = 1, nowMs = Date.now()): ConsumeResult {
    if (cost <= 0) {
      throw new Error('cost must be positive');
    }
    const existing = this.buckets.get(key) ?? {
      tokens: this.capacity,
      lastRefillMs: nowMs,
    };

    const elapsedSec = Math.max(0, (nowMs - existing.lastRefillMs) / 1000);
    const refilled = Math.min(this.capacity, existing.tokens + elapsedSec * this.refillPerSecond);

    if (refilled >= cost) {
      const nextTokens = refilled - cost;
      this.buckets.set(key, { tokens: nextTokens, lastRefillMs: nowMs });
      return {
        allowed: true,
        remaining: Number(nextTokens.toFixed(4)),
        retryAfterMs: 0,
      };
    }

    this.buckets.set(key, { tokens: refilled, lastRefillMs: nowMs });
    const deficit = cost - refilled;
    const retryAfterMs = Math.ceil((deficit / this.refillPerSecond) * 1000);

    return {
      allowed: false,
      remaining: Number(refilled.toFixed(4)),
      retryAfterMs,
    };
  }

  reset(key?: string): void {
    if (key) {
      this.buckets.delete(key);
    } else {
      this.buckets.clear();
    }
  }
}
`,
    },
    {
      path: 'src/rateLimiter.test.ts',
      language: 'typescript',
      content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { TokenBucketLimiter } from './rateLimiter';

test('allows bursts up to capacity and blocks overflow with retryAfterMs', () => {
  const limiter = new TokenBucketLimiter({ capacity: 3, refillPerSecond: 1 });
  const t0 = 1_000_000;

  assert.equal(limiter.consume('user-1', 1, t0).allowed, true);
  assert.equal(limiter.consume('user-1', 1, t0).allowed, true);
  assert.equal(limiter.consume('user-1', 1, t0).allowed, true);

  const blocked = limiter.consume('user-1', 1, t0);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMs, 1000);
});

test('refills tokens deterministically over elapsed time', () => {
  const limiter = new TokenBucketLimiter({ capacity: 5, refillPerSecond: 2 });
  const t0 = 2_000_000;

  assert.equal(limiter.consume('api-key', 5, t0).remaining, 0);
  // 1.5 seconds later -> 3 tokens refilled
  const after = limiter.consume('api-key', 2, t0 + 1500);
  assert.equal(after.allowed, true);
  assert.equal(after.remaining, 1);
});
`,
    },
    {
      path: 'README.md',
      language: 'markdown',
      content: `# Token Bucket Rate Limiter

Deterministic TypeScript rate limiter with \`node:test\` suite.

Try asking Kova Code Agent:
- "Add a sliding-window burst header helper and unit tests for multi-tenant isolation."
- "Add LRU max-bucket eviction so memory never grows unbounded, and write tests proving eviction."
`,
    },
  ];

  const orbitalWebAppFiles = [
    {
      path: 'index.html',
      language: 'html',
      content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Orbital Transfer Lab</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div>
        <h1>Orbital Transfer Lab</h1>
        <p>Live Hohmann transfer &amp; Keplerian velocity calculator (Earth LEO to target orbit)</p>
      </div>
      <div class="readout" id="deltaVBadge">Δv: -- km/s</div>
    </header>

    <main class="grid">
      <section class="panel controls">
        <label>
          <span>Initial Altitude r₁ (km)</span>
          <strong id="r1Val">400 km</strong>
          <input id="r1Input" type="range" min="200" max="2000" step="20" value="400" />
        </label>

        <label>
          <span>Target Altitude r₂ (km)</span>
          <strong id="r2Val">35786 km</strong>
          <input id="r2Input" type="range" min="500" max="42000" step="100" value="35786" />
        </label>

        <div class="presets">
          <button type="button" data-r1="400" data-r2="35786">ISS → GEO</button>
          <button type="button" data-r1="300" data-r2="20200">LEO → GPS</button>
          <button type="button" data-r1="400" data-r2="1200">LEO → Polar</button>
        </div>

        <div class="metrics" id="metricsGrid"></div>
      </section>

      <section class="panel stage">
        <canvas id="orbitCanvas" width="460" height="360"></canvas>
      </section>
    </main>
  </div>
  <script src="app.js"></script>
</body>
</html>
`,
    },
    {
      path: 'styles.css',
      language: 'css',
      content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: system-ui, -apple-system, sans-serif;
  background: #0b1120;
  color: #e2e8f0;
  padding: 18px;
}
.shell { max-width: 920px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.topbar {
  display: flex; justify-content: space-between; align-items: center; gap: 12px;
  padding: 14px 18px; background: #111827; border: 1px solid #1e293b; border-radius: 12px;
}
.topbar h1 { font-size: 18px; font-weight: 700; color: #f8fafc; }
.topbar p { font-size: 12px; color: #94a3b8; margin-top: 2px; }
.readout {
  font-family: ui-monospace, monospace; font-size: 13px; font-weight: 700;
  padding: 6px 12px; border-radius: 8px; background: #1d4ed8; color: #ffffff;
  white-space: nowrap; flex-shrink: 0;
}
.grid { display: grid; grid-template-columns: 310px 1fr; gap: 16px; }
@media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
.panel {
  background: #111827; border: 1px solid #1e293b; border-radius: 12px; padding: 16px;
}
.controls { display: flex; flex-direction: column; gap: 14px; }
label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: #cbd5e1; }
label strong { font-family: ui-monospace, monospace; color: #60a5fa; font-size: 13px; }
input[type="range"] { width: 100%; accent-color: #3b82f6; cursor: pointer; }
.presets { display: flex; gap: 6px; flex-wrap: wrap; }
.presets button {
  flex: 1; padding: 7px 8px; font-size: 11px; font-weight: 600;
  background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-radius: 8px; cursor: pointer;
}
.presets button:hover { background: #2563eb; border-color: #3b82f6; }
.metrics {
  display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px;
}
.metric {
  background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 9px 10px;
}
.metric span { display: block; font-size: 10px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.04em; }
.metric strong { display: block; font-family: ui-monospace, monospace; font-size: 13px; color: #f8fafc; margin-top: 3px; }
.stage { display: flex; align-items: center; justify-content: center; }
canvas { width: 100%; height: auto; max-height: 360px; border-radius: 8px; background: #060a14; }
`,
    },
    {
      path: 'app.js',
      language: 'javascript',
      content: `const MU_EARTH = 398600.4418; // km^3 / s^2
const R_EARTH = 6371.0; // km

const r1Input = document.getElementById('r1Input');
const r2Input = document.getElementById('r2Input');
const r1Val = document.getElementById('r1Val');
const r2Val = document.getElementById('r2Val');
const deltaVBadge = document.getElementById('deltaVBadge');
const metricsGrid = document.getElementById('metricsGrid');
const canvas = document.getElementById('orbitCanvas');
const ctx = canvas.getContext('2d');

let phase = 0;

function computeHohmann(alt1, alt2) {
  const r1 = R_EARTH + Math.min(alt1, alt2);
  const r2 = R_EARTH + Math.max(alt1, alt2);
  const aTransfer = (r1 + r2) / 2;
  const v1 = Math.sqrt(MU_EARTH / r1);
  const v2 = Math.sqrt(MU_EARTH / r2);
  const vPerigee = Math.sqrt(MU_EARTH * (2 / r1 - 1 / aTransfer));
  const vApogee = Math.sqrt(MU_EARTH * (2 / r2 - 1 / aTransfer));
  const dv1 = Math.abs(vPerigee - v1);
  const dv2 = Math.abs(v2 - vApogee);
  const totalDv = dv1 + dv2;
  const transferTimeHours = (Math.PI * Math.sqrt(Math.pow(aTransfer, 3) / MU_EARTH)) / 3600;
  return { r1, r2, dv1, dv2, totalDv, transferTimeHours };
}

function renderStats() {
  const alt1 = Number(r1Input.value);
  const alt2 = Number(r2Input.value);
  r1Val.textContent = alt1.toLocaleString() + ' km';
  r2Val.textContent = alt2.toLocaleString() + ' km';

  const res = computeHohmann(alt1, alt2);
  deltaVBadge.textContent = 'Δv: ' + res.totalDv.toFixed(3) + ' km/s';

  metricsGrid.innerHTML = [
    { k: 'Burn 1 (Perigee)', v: res.dv1.toFixed(3) + ' km/s' },
    { k: 'Burn 2 (Apogee)', v: res.dv2.toFixed(3) + ' km/s' },
    { k: 'Transfer Time', v: res.transferTimeHours.toFixed(2) + ' hrs' },
    { k: 'Semi-Major Axis', v: Math.round((res.r1 + res.r2) / 2).toLocaleString() + ' km' },
  ]
    .map((m) => '<div class="metric"><span>' + m.k + '</span><strong>' + m.v + '</strong></div>')
    .join('');

  return res;
}

function drawFrame() {
  const res = renderStats();
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  ctx.clearRect(0, 0, w, h);

  const maxRadius = Math.min(w, h) * 0.43;
  const scale = maxRadius / res.r2;
  const earthPx = Math.max(10, R_EARTH * scale);
  const r1Px = Math.max(earthPx + 10, res.r1 * scale);
  const r2Px = Math.max(r1Px + 18, res.r2 * scale);

  // Target orbit
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r2Px, 0, Math.PI * 2);
  ctx.stroke();

  // Initial orbit
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r1Px, 0, Math.PI * 2);
  ctx.stroke();

  // Hohmann transfer ellipse
  const aPx = (r1Px + r2Px) / 2;
  const cPx = aPx - r1Px;
  const bPx = Math.sqrt(Math.max(1, aPx * aPx - cPx * cPx));
  ctx.strokeStyle = '#f59e0b';
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.ellipse(cx - cPx, cy, aPx, bPx, 0, 0, Math.PI);
  ctx.stroke();
  ctx.setLineDash([]);

  // Earth
  ctx.fillStyle = '#2563eb';
  ctx.beginPath();
  ctx.arc(cx, cy, earthPx, 0, Math.PI * 2);
  ctx.fill();

  // Animated spacecraft along transfer ellipse
  phase = (phase + 0.015) % Math.PI;
  const sx = cx - cPx + aPx * Math.cos(phase);
  const sy = cy + bPx * Math.sin(phase);
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
  ctx.fill();

  requestAnimationFrame(drawFrame);
}

r1Input.addEventListener('input', renderStats);
r2Input.addEventListener('input', renderStats);
document.querySelectorAll('.presets button').forEach((btn) => {
  btn.addEventListener('click', () => {
    r1Input.value = btn.dataset.r1;
    r2Input.value = btn.dataset.r2;
    renderStats();
  });
});

renderStats();
drawFrame();
`,
    },
  ];

  const validatorFiles = [
    {
      path: 'src/validator.ts',
      language: 'typescript',
      content: `export type FieldType = 'string' | 'number' | 'boolean';

export interface FieldRule {
  type: FieldType;
  required?: boolean;
  min?: number;
  max?: number;
}

export type ObjectSchema = Record<string, FieldRule>;

export interface ValidationIssue {
  field: string;
  message: string;
}

export function validateRecord(
  data: Record<string, unknown>,
  schema: ObjectSchema,
): { valid: boolean; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];

  for (const [field, rule] of Object.entries(schema)) {
    const value = data[field];
    if (value === undefined || value === null) {
      if (rule.required) {
        issues.push({ field, message: 'Field is required.' });
      }
      continue;
    }

    if (typeof value !== rule.type) {
      issues.push({
        field,
        message: \`Expected \${rule.type} but received \${typeof value}.\`,
      });
      continue;
    }

    if (rule.type === 'number' && typeof value === 'number') {
      if (rule.min !== undefined && value < rule.min) {
        issues.push({ field, message: \`Must be >= \${rule.min}.\` });
      }
      if (rule.max !== undefined && value > rule.max) {
        issues.push({ field, message: \`Must be <= \${rule.max}.\` });
      }
    }

    if (rule.type === 'string' && typeof value === 'string') {
      if (rule.min !== undefined && value.length < rule.min) {
        issues.push({ field, message: \`Length must be >= \${rule.min}.\` });
      }
      if (rule.max !== undefined && value.length > rule.max) {
        issues.push({ field, message: \`Length must be <= \${rule.max}.\` });
      }
    }
  }

  return { valid: issues.length === 0, issues };
}
`,
    },
    {
      path: 'src/validator.test.ts',
      language: 'typescript',
      content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRecord } from './validator';

test('passes valid payloads and reports range and required errors', () => {
  const schema = {
    name: { type: 'string' as const, required: true, min: 2, max: 40 },
    budgetInr: { type: 'number' as const, required: true, min: 0, max: 6000 },
  };

  const ok = validateRecord({ name: 'Kova', budgetInr: 1200 }, schema);
  assert.equal(ok.valid, true);
  assert.equal(ok.issues.length, 0);

  const bad = validateRecord({ name: 'A', budgetInr: 9000 }, schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.issues.length, 2);
});
`,
    },
  ];

  const bugHuntFiles = [
    {
      path: 'src/checkout.ts',
      language: 'typescript',
      content: `export interface CartItem {
  sku: string;
  priceCents: number;
  qty: number;
}

export function calculateDiscountedTotal(items: CartItem[], couponCode?: string): number {
  let subtotal = 0;
  for (const item of items) {
    subtotal += item.priceCents * item.qty;
  }
  // BUG: loose equality & wrong multiplier (subtracts 80% instead of 20%!)
  if (couponCode == 'SAVE20') {
    return Math.round(subtotal * 0.2);
  }
  return subtotal;
}

export function parseSavedCart(rawJson: string): CartItem[] {
  // Defect: unguarded JSON.parse + empty catch pattern elsewhere
  const parsed = JSON.parse(rawJson);
  return Array.isArray(parsed) ? parsed : [];
}

export function formatCartBadgeHtml(label: string, el: { innerHTML: string }): void {
  // Security defect: DOM XSS sink via unescaped innerHTML
  el.innerHTML = '<span class="badge">' + label + '</span>';
}
`,
    },
    {
      path: 'src/checkout.test.ts',
      language: 'typescript',
      content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDiscountedTotal } from './checkout';

test('applies 20% SAVE20 discount cleanly', () => {
  const total = calculateDiscountedTotal([{ sku: 'PRO', priceCents: 1000, qty: 2 }], 'SAVE20');
  // Expected: 2000 * 0.8 = 1600 cents (currently returns 400 because of bug)
  assert.equal(total, 1600);
});
`,
    },
    {
      path: 'src/slugger.ts',
      language: 'typescript',
      content: `export function slugifyTitle(input: string): string {
  // TODO: collapse duplicate hyphens and trim leading/trailing hyphens
  return input.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
`,
    },
  ];

  return [
    {
      id: 'proj_rate_limiter',
      name: 'Rate Limiter & Tests',
      description: 'TypeScript token-bucket limiter with real node:test verification.',
      template: 'typescript',
      files: rateLimiterFiles,
      baselineFiles: rateLimiterFiles.map((f) => ({ ...f })),
      checkpoints: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'proj_bug_hunt',
      name: 'Bug Hunt & Feature Lab',
      description: 'Starter codebase with real failing tests, security defects, and missing test coverage to audit & auto-fix.',
      template: 'typescript',
      files: bugHuntFiles,
      baselineFiles: bugHuntFiles.map((f) => ({ ...f })),
      checkpoints: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'proj_orbital_webapp',
      name: 'Orbital Transfer Lab',
      description: 'GrokBuild-style interactive HTML/CSS/JS physics web app with live preview.',
      template: 'webapp',
      files: orbitalWebAppFiles,
      baselineFiles: orbitalWebAppFiles.map((f) => ({ ...f })),
      checkpoints: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'proj_schema_validator',
      name: 'Schema Validator',
      description: 'Lightweight TypeScript runtime schema validator ready for TDD agent edits.',
      template: 'api',
      files: validatorFiles,
      baselineFiles: validatorFiles.map((f) => ({ ...f })),
      checkpoints: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
    },
  ];
}
