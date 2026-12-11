import { MediaResolution, ThinkingLevel, Type } from '@google/genai';
import { generateEntityId } from '../src/lib/agentEngine.ts';
import type {
  ComputerUseAction,
  ComputerUseActionType,
  MonitorAnalyzeRequest,
  MonitorObservation,
  VisionTokenMode,
} from '../src/lib/types.ts';
import {
  extractUsageMetadata,
  FALLBACK_FREE_MODEL,
  getGeminiClient,
  isQuotaExceededError,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_CHARS = 5_600_000; // ~4 MB decoded image frame
const VALID_ACTION_TYPES = new Set<ComputerUseActionType>([
  'click',
  'type',
  'scroll',
  'hotkey',
  'navigate',
  'shell',
  'workspace_task',
  'workspace_email',
  'workspace_event',
]);

const MONITOR_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    detectedActivity: {
      type: Type.STRING,
      description: '3-8 word label of the active application or workflow.',
    },
    screenSummary: {
      type: Type.STRING,
      description: 'Concise 1-3 sentence visual breakdown of visible UI, state, and blockers.',
    },
    alerts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 4 concrete errors, warnings, or visual blockers detected.',
    },
    suggestedActions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 5 human-readable next steps.',
    },
    computerActions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          stepNumber: { type: Type.INTEGER, description: '1-based action order.' },
          actionType: {
            type: Type.STRING,
            description:
              'One of: click, type, scroll, hotkey, navigate, shell, workspace_task, workspace_email, workspace_event.',
          },
          targetLabel: {
            type: Type.STRING,
            description: 'Visible button, input, terminal, or tab name.',
          },
          xPercent: {
            type: Type.INTEGER,
            description: '0-1000 horizontal coordinate on the screen frame where this control appears.',
          },
          yPercent: {
            type: Type.INTEGER,
            description: '0-1000 vertical coordinate on the screen frame where this control appears.',
          },
          value: {
            type: Type.STRING,
            description: 'Text to type, shell command, URL, or shortcut keys.',
          },
          rationale: {
            type: Type.STRING,
            description: 'Short explanation of what this step accomplishes.',
          },
        },
        required: ['stepNumber', 'actionType', 'targetLabel', 'rationale'],
      },
      description: 'Up to 5 executable Computer-Use steps with screen coordinates (0-1000 grid).',
    },
    suggestedTasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Short task title (max 90 chars).',
          },
          notes: {
            type: Type.STRING,
            description: 'Brief task context (max 160 chars).',
          },
        },
        required: ['title', 'notes'],
      },
      description: 'Up to 3 follow-up Google Tasks based on what is visible on screen.',
    },
    proposedEmail: {
      type: Type.OBJECT,
      properties: {
        to: { type: Type.STRING },
        subject: { type: Type.STRING },
        body: { type: Type.STRING },
      },
      description: 'Optional follow-up email draft if an email/reply or recipient is relevant to the goal.',
    },
    proposedEvent: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        date: { type: Type.STRING, description: 'YYYY-MM-DD' },
        startTime: { type: Type.STRING, description: 'HH:MM 24h' },
        endTime: { type: Type.STRING, description: 'HH:MM 24h' },
        description: { type: Type.STRING },
      },
      description: 'Optional Google Calendar event if scheduling/meeting context is visible.',
    },
  },
  required: [
    'detectedActivity',
    'screenSummary',
    'alerts',
    'suggestedActions',
    'computerActions',
    'suggestedTasks',
  ],
};

interface RawMonitorJson {
  detectedActivity?: unknown;
  screenSummary?: unknown;
  alerts?: unknown;
  suggestedActions?: unknown;
  computerActions?: unknown;
  suggestedTasks?: unknown;
  proposedEmail?: unknown;
  proposedEvent?: unknown;
}

function cleanStringArray(val: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string')
    .map((s) => s.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function clampCoord(val: unknown): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(0, Math.min(1000, Math.round(val)));
}

function resolveVisionSettings(mode: VisionTokenMode): {
  mediaResolution: MediaResolution;
  primaryThinking: ThinkingLevel;
} {
  switch (mode) {
    case 'eco':
      return {
        mediaResolution: MediaResolution.MEDIA_RESOLUTION_LOW,
        primaryThinking: ThinkingLevel.LOW,
      };
    case 'balanced':
      return {
        mediaResolution: MediaResolution.MEDIA_RESOLUTION_MEDIUM,
        primaryThinking: ThinkingLevel.MEDIUM,
      };
    case 'crisp':
    default:
      return {
        mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
        primaryThinking: ThinkingLevel.HIGH,
      };
  }
}

export async function analyzeDeviceFrame(
  req: MonitorAnalyzeRequest,
): Promise<MonitorObservation> {
  const startedAt = Date.now();
  const mimeType = req.mimeType;
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error('Unsupported image format. Please capture a JPEG, PNG, or WebP frame.');
  }

  const rawBase64 = (req.imageBase64 || '').replace(/^data:image\/[a-z+]+;base64,/i, '').trim();
  if (!rawBase64 || rawBase64.length < 64) {
    throw new Error('Captured screen frame is empty. Please capture a screen or photo first.');
  }
  if (rawBase64.length > MAX_BASE64_CHARS) {
    throw new Error('Captured image is too large (max 4 MB).');
  }

  // Default to full-resolution 'crisp' Computer-Use inspection
  const tokenMode: VisionTokenMode =
    req.tokenMode === 'eco' || req.tokenMode === 'balanced' ? req.tokenMode : 'crisp';
  const { mediaResolution, primaryThinking } = resolveVisionSettings(tokenMode);

  const goal = (req.goal ?? '').trim().slice(0, 400);
  const deviceContext = (req.deviceContext ?? '').trim().slice(0, 260);
  const previousSummary = (req.previousSummary ?? '').trim().slice(0, 220);

  const promptText = [
    'You are Kova Computer-Use Visual Agent (Claude Cowork / Perplexity Computer-Use style).',
    'Inspect the screen frame thoroughly and generate a concrete, ordered action plan with 0-1000 normalized screen coordinates (xPercent, yPercent) targeting the exact buttons/fields visible.',
    'Also emit practical shell commands when a terminal or error fix is visible, and propose Google Tasks / Gmail / Calendar actions only when clearly helpful.',
    goal ? `User Goal: ${goal}` : 'Goal: Diagnose what is on screen, identify blockers, and guide step-by-step execution.',
    previousSummary ? `Previous observation: ${previousSummary}` : '',
    deviceContext ? `Device context: ${deviceContext}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  assertWithinBudget();
  const ai = getGeminiClient();

  const runWithModel = async (modelName: string, includeMediaRes = true) => {
    const isLite = modelName === FALLBACK_FREE_MODEL;
    return ai.models.generateContent({
      model: modelName,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: rawBase64,
            },
          },
          { text: promptText },
        ],
      },
      config: {
        ...(includeMediaRes ? { mediaResolution } : {}),
        thinkingConfig: {
          thinkingLevel: isLite ? ThinkingLevel.MINIMAL : primaryThinking,
        },
        responseMimeType: 'application/json',
        responseSchema: MONITOR_RESPONSE_SCHEMA,
      },
    });
  };

  let usedModel = PRIMARY_FREE_MODEL;
  let response;
  try {
    response = await runWithModel(PRIMARY_FREE_MODEL, true);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      usedModel = FALLBACK_FREE_MODEL;
      response = await runWithModel(FALLBACK_FREE_MODEL, false);
    } else {
      // Retry once without mediaResolution in case model endpoint rejects it
      try {
        response = await runWithModel(PRIMARY_FREE_MODEL, false);
      } catch {
        throw err;
      }
    }
  }

  const tokenUsage = extractUsageMetadata(response);
  const recorded = recordGeminiUsage({
    model: usedModel,
    promptTokens: tokenUsage.promptTokens,
    outputTokens: tokenUsage.outputTokens,
    thoughtTokens: tokenUsage.thoughtTokens,
  });
  tokenUsage.costInr = recorded.lastCostInr;
  const jsonText = (response.text ?? '{}').trim();
  let parsed: RawMonitorJson = {};
  try {
    parsed = JSON.parse(jsonText) as RawMonitorJson;
  } catch {
    parsed = {
      detectedActivity: 'Screen snapshot analyzed',
      screenSummary: jsonText.slice(0, 800) || 'Analysis returned empty output.',
      alerts: [],
      suggestedActions: [],
      computerActions: [],
      suggestedTasks: [],
    };
  }

  const rawActions = Array.isArray(parsed.computerActions) ? parsed.computerActions : [];
  const computerActions: ComputerUseAction[] = rawActions
    .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
    .map((a, idx) => {
      const rawType = String(a.actionType ?? 'click').trim().toLowerCase() as ComputerUseActionType;
      const actionType: ComputerUseActionType = VALID_ACTION_TYPES.has(rawType) ? rawType : 'click';
      return {
        stepNumber:
          typeof a.stepNumber === 'number' && Number.isFinite(a.stepNumber)
            ? Math.max(1, Math.round(a.stepNumber))
            : idx + 1,
        actionType,
        targetLabel: String(a.targetLabel ?? 'Target control').trim().slice(0, 120),
        xPercent: clampCoord(a.xPercent),
        yPercent: clampCoord(a.yPercent),
        value: typeof a.value === 'string' && a.value.trim() ? a.value.trim().slice(0, 500) : undefined,
        rationale: String(a.rationale ?? '').trim().slice(0, 240),
      };
    })
    .filter((a) => a.targetLabel.length > 0)
    .slice(0, 6);

  const rawTasks = Array.isArray(parsed.suggestedTasks) ? parsed.suggestedTasks : [];
  const suggestedTasks = rawTasks
    .filter(
      (t): t is { title?: unknown; notes?: unknown } =>
        Boolean(t) && typeof t === 'object',
    )
    .map((t) => ({
      title: String(t.title ?? '').trim().slice(0, 120),
      notes: String(t.notes ?? '').trim().slice(0, 300),
    }))
    .filter((t) => t.title.length > 0)
    .slice(0, 4);

  const rawEmail =
    parsed.proposedEmail && typeof parsed.proposedEmail === 'object'
      ? (parsed.proposedEmail as { to?: unknown; subject?: unknown; body?: unknown })
      : null;
  const proposedEmail =
    rawEmail && typeof rawEmail.subject === 'string' && rawEmail.subject.trim()
      ? {
          to: String(rawEmail.to ?? '').trim().slice(0, 140),
          subject: rawEmail.subject.trim().slice(0, 200),
          body: String(rawEmail.body ?? '').trim().slice(0, 3000),
        }
      : undefined;

  const rawEvent =
    parsed.proposedEvent && typeof parsed.proposedEvent === 'object'
      ? (parsed.proposedEvent as {
          summary?: unknown;
          date?: unknown;
          startTime?: unknown;
          endTime?: unknown;
          description?: unknown;
        })
      : null;
  const proposedEvent =
    rawEvent && typeof rawEvent.summary === 'string' && rawEvent.summary.trim()
      ? {
          summary: rawEvent.summary.trim().slice(0, 160),
          date: String(rawEvent.date ?? new Date().toISOString().slice(0, 10)).slice(0, 10),
          startTime: String(rawEvent.startTime ?? '10:00').slice(0, 5),
          endTime: String(rawEvent.endTime ?? '10:30').slice(0, 5),
          description:
            typeof rawEvent.description === 'string' ? rawEvent.description.slice(0, 500) : undefined,
        }
      : undefined;

  return {
    id: generateEntityId('obs'),
    capturedAt: new Date().toISOString(),
    source: req.source === 'screen' ? 'screen' : 'snapshot',
    goal: goal || 'Computer-Use visual diagnosis & action execution',
    detectedActivity:
      typeof parsed.detectedActivity === 'string' && parsed.detectedActivity.trim()
        ? parsed.detectedActivity.trim().slice(0, 120)
        : 'Active workspace detected',
    screenSummary:
      typeof parsed.screenSummary === 'string' && parsed.screenSummary.trim()
        ? parsed.screenSummary.trim().slice(0, 1200)
        : 'Screen frame captured and reviewed.',
    alerts: cleanStringArray(parsed.alerts, 5, 220),
    suggestedActions: cleanStringArray(parsed.suggestedActions, 6, 260),
    computerActions,
    suggestedTasks,
    proposedEmail,
    proposedEvent,
    modelUsed: usedModel,
    durationMs: Math.max(1, Date.now() - startedAt),
    tokenMode,
    tokenUsage,
  };
}
