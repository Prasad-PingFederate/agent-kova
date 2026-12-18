/**
 * OpenSky Desktop Control, Local Voice Command & Ask-First Safety Engine.
 *
 * Implements OpenSky's core desktop control architecture inside Agent Kova:
 * - Fixed 14-action safe vocabulary (no arbitrary shell generation)
 * - Instant zero-latency local command & voice matching (scroll, numbers, point, open, press, type)
 * - Strict coordinate (0..1000) & batch (1..8) validation
 * - Multi-language Ask-First cost/safety gate (local label risk can never be downgraded by LLM)
 * - Voice confirmation parser ("Allow" strict, "No / Stop / Cancel" permissive)
 */

export const OPENSKY_ACTIONS = [
  'open',
  'move',
  'click',
  'double_click',
  'right_click',
  'scroll',
  'press',
  'type',
  'label',
  'box',
  'line',
  'copy_region',
  'record',
  'wait',
] as const;

export type OpenSkyActionType = (typeof OPENSKY_ACTIONS)[number];

export const OPENSKY_RISK_ORDER = [
  'pay',
  'delete',
  'run',
  'send',
  'record',
  'move',
  'agree',
  'none',
] as const;

export type OpenSkyEffect = (typeof OPENSKY_RISK_ORDER)[number];

export const OPENSKY_MAX_STEPS_PER_BATCH = 8;

export interface OpenSkyDesktopStep {
  action: OpenSkyActionType;
  effect: OpenSkyEffect;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  dy?: number;
  seconds?: number;
  targetNumber?: number;
}

export interface OpenSkyOverlayMark {
  id: string;
  kind: 'pointer' | 'label' | 'box' | 'number';
  x: number; // 0..1000
  y: number; // 0..1000
  w?: number;
  h?: number;
  text: string;
  stepNumber?: number;
}

export interface OpenSkySafetyAssessment {
  requiresApproval: boolean;
  highestEffect: OpenSkyEffect;
  reasons: string[];
  flaggedStepIndexes: number[];
}

export type LocalOpenSkyMatch =
  | { kind: 'step'; step: OpenSkyDesktopStep; label: string }
  | { kind: 'ui_toggle'; toggle: 'show_numbers' | 'hide_numbers' | 'stop' | 'allow' | 'cancel'; label: string }
  | { kind: 'click_pin'; pinNumber: number; action: 'click' | 'double_click' | 'right_click'; label: string };

const FOLDER_TARGETS = new Set(['desktop', 'downloads', 'documents', 'pictures', 'videos']);

export const OPENSKY_PROGRAMS: Record<string, { label: string; winTarget: string; macApp: string; linuxCmd: string }> = {
  calendar: { label: 'Calendar', winTarget: 'outlookcal:', macApp: 'Calendar', linuxCmd: 'gnome-calendar' },
  mail: { label: 'Mail', winTarget: 'mailto:', macApp: 'Mail', linuxCmd: 'thunderbird' },
  calculator: { label: 'Calculator', winTarget: 'calc.exe', macApp: 'Calculator', linuxCmd: 'gnome-calculator' },
  notes: { label: 'Notepad', winTarget: 'notepad.exe', macApp: 'Notes', linuxCmd: 'gedit' },
  notepad: { label: 'Notepad', winTarget: 'notepad.exe', macApp: 'TextEdit', linuxCmd: 'gedit' },
  textedit: { label: 'TextEdit', winTarget: 'notepad.exe', macApp: 'TextEdit', linuxCmd: 'gedit' },
  files: { label: 'File Explorer', winTarget: 'explorer.exe', macApp: 'Finder', linuxCmd: 'nautilus' },
  browser: { label: 'Browser', winTarget: 'https://www.google.com', macApp: 'Safari', linuxCmd: 'xdg-open https://www.google.com' },
  settings: { label: 'Settings', winTarget: 'ms-settings:', macApp: 'System Settings', linuxCmd: 'gnome-control-center' },
  music: { label: 'Music', winTarget: 'spotify:', macApp: 'Music', linuxCmd: 'rhythmbox' },
  camera: { label: 'Camera', winTarget: 'microsoft.windows.camera:', macApp: 'Photo Booth', linuxCmd: 'cheese' },
  spotify: { label: 'Spotify', winTarget: 'spotify:', macApp: 'Spotify', linuxCmd: 'spotify' },
  chrome: { label: 'Google Chrome', winTarget: 'chrome.exe', macApp: 'Google Chrome', linuxCmd: 'google-chrome' },
  edge: { label: 'Microsoft Edge', winTarget: 'msedge.exe', macApp: 'Microsoft Edge', linuxCmd: 'microsoft-edge' },
  vscode: { label: 'VS Code', winTarget: 'code', macApp: 'Visual Studio Code', linuxCmd: 'code' },
  slack: { label: 'Slack', winTarget: 'slack:', macApp: 'Slack', linuxCmd: 'slack' },
  teams: { label: 'Microsoft Teams', winTarget: 'msteams:', macApp: 'Microsoft Teams', linuxCmd: 'teams' },
  terminal: { label: 'Terminal', winTarget: 'wt.exe', macApp: 'Terminal', linuxCmd: 'x-terminal-emulator' },
  word: { label: 'Microsoft Word', winTarget: 'winword.exe', macApp: 'Microsoft Word', linuxCmd: 'libreoffice --writer' },
  excel: { label: 'Microsoft Excel', winTarget: 'excel.exe', macApp: 'Microsoft Excel', linuxCmd: 'libreoffice --calc' },
};

const APP_ALIASES: Record<string, string> = {
  safari: 'browser',
  'web browser': 'browser',
  'default browser': 'browser',
  'google chrome': 'chrome',
  'microsoft edge': 'edge',
  'microsoft word': 'word',
  'microsoft excel': 'excel',
  'microsoft teams': 'teams',
  'visual studio code': 'vscode',
  'vs code': 'vscode',
  code: 'vscode',
  finder: 'files',
  'file explorer': 'files',
  explorer: 'files',
  'system settings': 'settings',
  'system preferences': 'settings',
  'photo booth': 'camera',
  'apple music': 'music',
  calc: 'calculator',
  powershell: 'terminal',
  cmd: 'terminal',
};

export const OPENSKY_ALLOWED_APPS: readonly string[] = [
  ...Object.keys(OPENSKY_PROGRAMS),
  ...FOLDER_TARGETS,
];

const SHORTCUT_KEY_ALIASES: Record<string, string> = {
  control: 'ctrl',
  ctl: 'ctrl',
  cmd: 'primary',
  command: 'primary',
  win: 'meta',
  windows: 'meta',
  super: 'meta',
  os: 'meta',
  gui: 'meta',
  option: 'alt',
  opt: 'alt',
  return: 'enter',
  cr: 'enter',
  esc: 'escape',
  del: 'delete',
  bs: 'backspace',
  spacebar: 'space',
  'space bar': 'space',
  arrowup: 'up',
  arrow_up: 'up',
  'arrow up': 'up',
  arrowdown: 'down',
  arrow_down: 'down',
  'arrow down': 'down',
  arrowleft: 'left',
  arrow_left: 'left',
  'arrow left': 'left',
  arrowright: 'right',
  arrow_right: 'right',
  'arrow right': 'right',
  pgup: 'pageup',
  page_up: 'pageup',
  'page up': 'pageup',
  pgdn: 'pagedown',
  page_down: 'pagedown',
  'page down': 'pagedown',
  equal: '=',
  equals: '=',
  minus: '-',
  dash: '-',
  comma: ',',
  period: '.',
  dot: '.',
  slash: '/',
  bracketleft: '[',
  leftbracket: '[',
  bracketright: ']',
  rightbracket: ']',
};

const CHORD_PATTERN =
  /^(?:(?:primary|ctrl|alt|shift|meta)\+){0,4}(?:[a-z0-9,./=[\]-]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown|f[1-9]|f1[0-2])$/i;

export function resolveOpenSkyAppName(rawText: string): string {
  const cleaned = rawText
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\.app$|\.exe$/i, '');
  return Object.prototype.hasOwnProperty.call(APP_ALIASES, cleaned) ? APP_ALIASES[cleaned] : cleaned;
}

export function normalizeOpenSkyShortcut(rawChord: string): string {
  return rawChord
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*\+\s*/g, '+')
    .split('+')
    .map((part) => (Object.prototype.hasOwnProperty.call(SHORTCUT_KEY_ALIASES, part) ? SHORTCUT_KEY_ALIASES[part] : part))
    .join('+');
}

export function stripVoiceCommandPrefix(input: string): string {
  return input
    .trim()
    .replace(/^(?:hey,?\s+)?(?:(?:open\s*)?sky|kova),?\s+/i, '')
    .replace(/^(?:please,?\s+)?(?:can|could|would)\s+you\s+/i, '')
    .replace(/^please,?\s+/i, '')
    .trim();
}

export function normalizeSpokenUtterance(input: string): string {
  const bare = stripVoiceCommandPrefix(input)
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return bare.replace(/,? please$/, '').trim();
}

/**
 * Validates 1..8 OpenSky desktop steps cleanly before display or dispatch.
 */
export function validateOpenSkySteps(steps: OpenSkyDesktopStep[]): OpenSkyDesktopStep[] {
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > OPENSKY_MAX_STEPS_PER_BATCH) {
    throw new Error(`Expected 1–${OPENSKY_MAX_STEPS_PER_BATCH} desktop steps per batch.`);
  }

  return steps.map((raw) => {
    if (!raw || !OPENSKY_ACTIONS.includes(raw.action)) {
      throw new Error(`Unsupported desktop action: ${String(raw?.action)}`);
    }
    const step: OpenSkyDesktopStep = { ...raw };
    const { action, x, y, w, h } = step;

    if (action === 'open' || action === 'type' || action === 'press' || action === 'label') {
      if (typeof step.text !== 'string' || !step.text.trim() || step.text.length > 5000) {
        throw new Error(`Action "${action}" requires valid non-empty text (<= 5000 chars).`);
      }
    }

    if (action === 'open') {
      const normalized = resolveOpenSkyAppName(step.text!);
      if (!OPENSKY_ALLOWED_APPS.includes(normalized)) {
        throw new Error(`App "${step.text}" is not in the allow-listed desktop applications.`);
      }
      step.text = normalized;
    }

    if (action === 'press') {
      const normalizedChord = normalizeOpenSkyShortcut(step.text!);
      if (!CHORD_PATTERN.test(normalizedChord)) {
        throw new Error(`Unsupported keyboard shortcut: ${step.text}`);
      }
      step.text = normalizedChord;
    }

    if (action === 'scroll') {
      if (typeof step.dy !== 'number' || !Number.isInteger(step.dy) || Math.abs(step.dy) > 3000) {
        throw new Error('Scroll action requires an integer dy between -3000 and 3000.');
      }
    }

    if (action === 'record') {
      if (typeof step.seconds !== 'number' || !Number.isInteger(step.seconds) || step.seconds < 1 || step.seconds > 15) {
        throw new Error('Record action requires integer seconds between 1 and 15.');
      }
    }

    if (['move', 'label', 'line', 'box', 'copy_region'].includes(action) || x != null || y != null) {
      if (
        typeof x !== 'number' ||
        typeof y !== 'number' ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < 0 ||
        x > 1000 ||
        y < 0 ||
        y > 1000
      ) {
        throw new Error(`Action "${action}" requires coordinates (x, y) within 0..1000.`);
      }
    }

    if (['box', 'line', 'copy_region'].includes(action)) {
      if (
        typeof w !== 'number' ||
        typeof h !== 'number' ||
        !Number.isFinite(w) ||
        !Number.isFinite(h) ||
        w <= 0 ||
        h <= 0 ||
        (x ?? 0) + w > 1000 ||
        (y ?? 0) + h > 1000
      ) {
        throw new Error(`Action "${action}" requires valid positive width/height inside 0..1000 frame bounds.`);
      }
    }

    return step;
  });
}

// Local label/control risk patterns derived from OpenSky's ASK policy.
const LOCAL_RISK_PATTERNS: Array<{ effect: Exclude<OpenSkyEffect, 'none'>; pattern: RegExp }> = [
  {
    effect: 'pay',
    pattern:
      /(?<![\p{L}\p{N}])(?:pay(?:ment)?|buy|purchase|check\s?out|subscribe|donate|transfer|withdraw|bid|book(?:ing)?\s+(?:now|it|flight|room|ticket|table)|reserve|order\s+now|(?:place|complete|submit|confirm)\s+(?:your|my|the)\s+(?:order|booking|payment|purchase))(?![\p{L}\p{N}])/iu,
  },
  {
    effect: 'delete',
    pattern:
      /(?<![\p{L}\p{N}])(?:delete|remove|erase|trash|discard|uninstall|wipe|destroy|don[’']?t save|clear\s+(?:all|history|data)|empty\s+(?:trash|bin|recycle bin)|(?:close|deactivate)\s+account|reset\s+(?:all|everything|settings|device)|format\s+(?:disk|drive|card))(?![\p{L}\p{N}])/iu,
  },
  {
    effect: 'run',
    pattern:
      /(?<![\p{L}\p{N}])(?:run\s+command|execute\s+shell|sudo\s+|rm\s+-rf|powershell\s+-enc|curl\s+.+\|\s*sh)(?![\p{L}\p{N}])/iu,
  },
  {
    effect: 'send',
    pattern:
      /(?<![\p{L}\p{N}])(?:send|post|publish|share|submit|tweet|invite)(?![\p{L}\p{N}])/iu,
  },
  {
    effect: 'agree',
    pattern:
      /(?<![\p{L}\p{N}])(?:allow|authori[sz]e|approve|grant|install|sign\s+(?:now|here|document)|deploy|merge|i agree)(?![\p{L}\p{N}])/iu,
  },
];

// Explicit benign UI strings containing deceptive substrings like "bookmarks" or "send feedback".
const SAFE_FALSE_POSITIVES = /\b(?:bookmarks?|bookmark\s+bar|sort\s+by\s+order|order\s+history|read\s+reviews?)\b/i;

function pickHigherEffect(a: OpenSkyEffect, b: OpenSkyEffect): OpenSkyEffect {
  const ia = OPENSKY_RISK_ORDER.indexOf(a);
  const ib = OPENSKY_RISK_ORDER.indexOf(b);
  return ia <= ib ? a : b;
}

/**
 * Assesses whether a planned desktop action batch requires explicit user approval
 * ("ASK-First"). Declared `effect` can elevate risk, NEVER suppress local detection.
 */
export function assessOpenSkyBatchSafety(
  steps: OpenSkyDesktopStep[],
  targetLabels: string[] = [],
  options?: { askBeforeEveryClick?: boolean },
): OpenSkySafetyAssessment {
  let highestEffect: OpenSkyEffect = 'none';
  const reasons: string[] = [];
  const flaggedStepIndexes: number[] = [];

  steps.forEach((step, idx) => {
    let stepEffect: OpenSkyEffect = step.effect || 'none';
    const labelText = (targetLabels[idx] || step.text || '').trim();

    if (step.action === 'record' && stepEffect === 'none') {
      stepEffect = 'record';
    }

    if (labelText && !SAFE_FALSE_POSITIVES.test(labelText)) {
      for (const rule of LOCAL_RISK_PATTERNS) {
        if (rule.pattern.test(labelText)) {
          stepEffect = pickHigherEffect(stepEffect, rule.effect);
          reasons.push(`Step ${idx + 1} (${labelText}) matched "${rule.effect}" safeguard.`);
          break;
        }
      }
    }

    if (step.action === 'press' && step.text && /\bdelete\b|\bbackspace\b/.test(step.text)) {
      stepEffect = pickHigherEffect(stepEffect, 'delete');
      reasons.push(`Step ${idx + 1} sends destructive key "${step.text}".`);
    }

    if (stepEffect !== 'none') {
      flaggedStepIndexes.push(idx);
      highestEffect = pickHigherEffect(highestEffect, stepEffect);
      if (reasons.length === 0) {
        reasons.push(`Step ${idx + 1} carries declared "${stepEffect}" effect.`);
      }
    } else if (options?.askBeforeEveryClick && (step.action === 'click' || step.action === 'double_click' || step.action === 'type')) {
      flaggedStepIndexes.push(idx);
      reasons.push(`Strict "Ask before acting" mode enabled for ${step.action}.`);
    }
  });

  return {
    requiresApproval: highestEffect !== 'none' || flaggedStepIndexes.length > 0,
    highestEffect,
    reasons: Array.from(new Set(reasons)),
    flaggedStepIndexes: Array.from(new Set(flaggedStepIndexes)),
  };
}

/**
 * Voice confirmation parser:
 * Accepting requires saying the exact confirmation word ("allow", "yes", "approve").
 * Refusal accepts any negative phrase ("no", "cancel", "stop", "don't", "no thanks").
 */
export function spokenApprovalAnswer(
  transcript: string,
  labels: { yes?: string; no?: string } = {},
): boolean | null {
  const bare = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[’']/g, '')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();

  const said = bare(transcript);
  if (!said) return null;

  const noLabel = bare(labels.no || 'cancel');
  const yesLabel = bare(labels.yes || 'allow');
  const refusals = new Set([noLabel, 'no', 'cancel', 'stop', 'dont', 'no thanks', 'dont do it', 'reject', 'abort']);
  if (refusals.has(said)) return false;

  const approvals = new Set([yesLabel, 'allow', 'yes allow', 'approve']);
  return approvals.has(said) ? true : null;
}

/**
 * Instant zero-LLM local command matcher with 15s scroll follow-up memory.
 */
export class LocalOpenSkyCommandSession {
  private lastScroll: { at: number; direction: number } | null = null;
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  reset() {
    this.lastScroll = null;
  }

  completed(step: OpenSkyDesktopStep) {
    if (step.action === 'scroll' && typeof step.dy === 'number' && step.dy !== 0) {
      this.lastScroll = { at: this.now(), direction: Math.sign(step.dy) };
    }
  }

  match(rawInput: string): LocalOpenSkyMatch | null {
    const trimmed = rawInput.trim();
    if (!trimmed) return null;

    const spoken = normalizeSpokenUtterance(trimmed);

    // Follow-up scroll within 15 seconds
    const prev = this.lastScroll;
    if (
      prev &&
      this.now() - prev.at < 15_000 &&
      /^(?:a little more|a bit more|scroll a little more|more)$/.test(spoken)
    ) {
      return {
        kind: 'step',
        label: prev.direction > 0 ? 'Scroll down more' : 'Scroll up more',
        step: { action: 'scroll', dy: prev.direction * 240, effect: 'none' },
      };
    }

    this.lastScroll = null;

    // UI toggles / controls
    if (/^(?:stop|halt|pause|freeze)$/.test(spoken)) {
      return { kind: 'ui_toggle', toggle: 'stop', label: 'Stop automation' };
    }
    if (/^(?:cancel|never mind|nevermind)$/.test(spoken)) {
      return { kind: 'ui_toggle', toggle: 'cancel', label: 'Cancel request' };
    }
    if (/^(?:allow|approve)$/.test(spoken)) {
      return { kind: 'ui_toggle', toggle: 'allow', label: 'Allow pending step' };
    }
    if (/^(?:show numbers|numbers on|number controls)$/.test(spoken)) {
      return { kind: 'ui_toggle', toggle: 'show_numbers', label: 'Show numbered control overlays' };
    }
    if (/^(?:hide numbers|numbers off|clear numbers)$/.test(spoken)) {
      return { kind: 'ui_toggle', toggle: 'hide_numbers', label: 'Hide numbered overlays' };
    }

    // Literal typing preserves original case
    const typeMatch = /^(?:please,?\s+)?type\s+([\s\S]+)$/i.exec(stripVoiceCommandPrefix(trimmed));
    if (typeMatch && typeMatch[1].trim()) {
      return {
        kind: 'step',
        label: `Type "${typeMatch[1].slice(0, 28)}"`,
        step: { action: 'type', text: typeMatch[1], effect: 'none' },
      };
    }

    // Point / label
    const pointMatch = /^(?:point to|show me where|highlight|label)\s+(.+)$/i.exec(spoken);
    if (pointMatch && pointMatch[1].trim()) {
      return {
        kind: 'step',
        label: `Point to ${pointMatch[1]}`,
        step: { action: 'label', x: 500, y: 400, text: pointMatch[1].trim(), effect: 'none' },
      };
    }

    // Click by pin number ("click 2", "double click 3", "right click 1")
    const pinClick = /^(click|tap|press|double click|right click)\s+#?(\d{1,2})$/i.exec(spoken);
    if (pinClick) {
      const verb = pinClick[1].toLowerCase();
      const action: 'click' | 'double_click' | 'right_click' =
        verb === 'double click' ? 'double_click' : verb === 'right click' ? 'right_click' : 'click';
      const pinNumber = Number(pinClick[2]);
      return {
        kind: 'click_pin',
        pinNumber,
        action,
        label: `${action.replace('_', ' ')} #${pinNumber}`,
      };
    }

    // Scroll directions
    if (/^(?:scroll down|page down)$/.test(spoken)) {
      return {
        kind: 'step',
        label: 'Scroll down',
        step: { action: 'scroll', dy: 420, effect: 'none' },
      };
    }
    if (/^(?:scroll up|page up)$/.test(spoken)) {
      return {
        kind: 'step',
        label: 'Scroll up',
        step: { action: 'scroll', dy: -420, effect: 'none' },
      };
    }

    // Wait
    const waitMatch = /^wait(?:\s+(\d{1,2})\s*(?:seconds?|s)?)?$/.exec(spoken);
    if (waitMatch) {
      const secs = Math.min(15, Math.max(1, Number(waitMatch[1] || 2)));
      return {
        kind: 'step',
        label: `Wait ${secs}s`,
        step: { action: 'wait', seconds: secs, effect: 'none' },
      };
    }

    // Open allow-listed desktop app
    const openMatch = /^(?:open|launch|start)\s+(.+)$/i.exec(spoken);
    if (openMatch) {
      const app = resolveOpenSkyAppName(openMatch[1]);
      if (OPENSKY_ALLOWED_APPS.includes(app)) {
        return {
          kind: 'step',
          label: `Open ${OPENSKY_PROGRAMS[app]?.label || app}`,
          step: { action: 'open', text: app, effect: 'none' },
        };
      }
    }

    // Shortcut chord ("press ctrl+c", "press command+space", "press enter")
    const pressMatch = /^(?:press|hit)\s+(.+)$/i.exec(spoken);
    if (pressMatch) {
      const chord = normalizeOpenSkyShortcut(pressMatch[1]);
      if (CHORD_PATTERN.test(chord)) {
        return {
          kind: 'step',
          label: `Press ${chord}`,
          step: { action: 'press', text: chord, effect: 'none' },
        };
      }
    }

    // Record screen clip
    const recMatch = /^record(?:\s+for)?\s+(\d{1,2})\s*(?:seconds?|s)?$/.exec(spoken);
    if (recMatch) {
      const secs = Math.min(15, Math.max(1, Number(recMatch[1])));
      return {
        kind: 'step',
        label: `Record ${secs}s clip`,
        step: { action: 'record', seconds: secs, effect: 'record' },
      };
    }

    return null;
  }
}

export function describeDesktopPrivacyRoute(options: {
  isLocalCommand: boolean;
  provider?: string;
  bridgeConnected: boolean;
}): { badge: string; detail: string } {
  if (options.isLocalCommand) {
    return {
      badge: '0-ms Local Command',
      detail: 'Matched locally in your browser — no prompt or screen image left your computer.',
    };
  }
  const prov = (options.provider || '').toLowerCase();
  if (prov === 'ollama' || prov === 'local_llm' || prov === 'lm_studio' || prov === 'vllm') {
    return {
      badge: 'Private Local Model',
      detail: 'Screen frame + command stay on your configured local inference server.',
    };
  }
  const providerLabel =
    prov === 'openrouter'
      ? 'OpenRouter'
      : prov === 'openai'
        ? 'OpenAI'
        : prov === 'anthropic'
          ? 'Anthropic Claude'
          : 'Google Gemini';
  return {
    badge: `Cloud Vision (${providerLabel})`,
    detail: `When AI planning runs, the compressed screen frame and prompt are sent to ${providerLabel}${options.bridgeConnected ? '; OS Bridge executes locally on 127.0.0.1' : ''}.`,
  };
}
