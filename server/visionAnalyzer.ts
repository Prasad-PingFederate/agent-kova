import { MediaResolution, ThinkingLevel, Type } from '@google/genai';
import { generateEntityId } from '../src/lib/agentEngine.ts';
import type {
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

const MONITOR_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    detectedActivity: {
      type: Type.STRING,
      description: '3-7 word activity label.',
    },
    screenSummary: {
      type: Type.STRING,
      description: 'Concise 1-3 sentence summary of visible apps, errors, or state.',
    },
    alerts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 3 concrete errors or blockers spotted.',
    },
    suggestedActions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 4 short next steps.',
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
      description: 'Up to 2 follow-up tasks if clearly needed.',
    },
  },
  required: ['detectedActivity', 'screenSummary', 'alerts', 'suggestedActions', 'suggestedTasks'],
};

interface RawMonitorJson {
  detectedActivity?: unknown;
  screenSummary?: unknown;
  alerts?: unknown;
  suggestedActions?: unknown;
  suggestedTasks?: unknown;
}

function cleanStringArray(val: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string')
    .map((s) => s.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function resolveVisionSettings(mode: VisionTokenMode): {
  mediaResolution: MediaResolution;
  primaryThinking: ThinkingLevel;
} {
  switch (mode) {
    case 'crisp':
      return {
        mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
        primaryThinking: ThinkingLevel.MEDIUM,
      };
    case 'balanced':
      return {
        mediaResolution: MediaResolution.MEDIA_RESOLUTION_MEDIUM,
        primaryThinking: ThinkingLevel.LOW,
      };
    case 'eco':
    default:
      return {
        mediaResolution: MediaResolution.MEDIA_RESOLUTION_LOW,
        primaryThinking: ThinkingLevel.LOW,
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

  const tokenMode: VisionTokenMode =
    req.tokenMode === 'crisp' || req.tokenMode === 'balanced' ? req.tokenMode : 'eco';
  const { mediaResolution, primaryThinking } = resolveVisionSettings(tokenMode);

  const goal = (req.goal ?? '').trim().slice(0, 300);
  const deviceContext = (req.deviceContext ?? '').trim().slice(0, 220);
  const previousSummary = (req.previousSummary ?? '').trim().slice(0, 180);

  const promptText = [
    'Inspect this screen/device image concisely. Report only directly visible facts.',
    goal ? `Focus: ${goal}` : 'Focus: Identify active task, errors, and next steps.',
    previousSummary ? `Previous scan: ${previousSummary} (highlight what changed).` : '',
    deviceContext ? `Device: ${deviceContext}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  assertWithinBudget();
  const ai = getGeminiClient();

  const runWithModel = async (modelName: string) => {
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
        mediaResolution,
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
    response = await runWithModel(PRIMARY_FREE_MODEL);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      usedModel = FALLBACK_FREE_MODEL;
      response = await runWithModel(FALLBACK_FREE_MODEL);
    } else {
      throw err;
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
      suggestedTasks: [],
    };
  }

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

  return {
    id: generateEntityId('obs'),
    capturedAt: new Date().toISOString(),
    source: req.source === 'screen' ? 'screen' : 'snapshot',
    goal: goal || 'General screen & workflow monitor',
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
    suggestedTasks,
    modelUsed: usedModel,
    durationMs: Math.max(1, Date.now() - startedAt),
    tokenMode,
    tokenUsage,
  };
}
