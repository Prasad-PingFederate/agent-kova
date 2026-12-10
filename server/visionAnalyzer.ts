import { Type } from '@google/genai';
import { generateEntityId } from '../src/lib/agentEngine';
import type { MonitorAnalyzeRequest, MonitorObservation } from '../src/lib/types';
import {
  FALLBACK_FREE_MODEL,
  getGeminiClient,
  isQuotaExceededError,
  PRIMARY_FREE_MODEL,
} from './agentRunner';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_CHARS = 5_600_000; // ~4 MB decoded image frame

const MONITOR_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    detectedActivity: {
      type: Type.STRING,
      description: 'Short 3-8 word label describing what the user is currently doing on screen.',
    },
    screenSummary: {
      type: Type.STRING,
      description: 'Clear 2-4 sentence summary of visible apps, tabs, errors, or progress on screen.',
    },
    alerts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 4 concrete errors, warnings, notifications, or blockers spotted on screen.',
    },
    suggestedActions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 5 actionable step-by-step computer-use instructions the user can perform next.',
    },
    suggestedTasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Concise actionable task title suitable for Google Tasks (max 100 chars).',
          },
          notes: {
            type: Type.STRING,
            description: 'Brief context or details for this task (max 240 chars).',
          },
        },
        required: ['title', 'notes'],
      },
      description: 'Up to 3 follow-up tasks worth tracking in Google Tasks based on the screen.',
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

  const goal = (req.goal ?? '').trim().slice(0, 400);
  const deviceContext = (req.deviceContext ?? '').trim().slice(0, 400);

  const promptText = [
    'You are Kova Computer-Use Vision Assistant inspecting a user-shared screen or device snapshot.',
    goal ? `User focus goal: ${goal}` : 'User focus goal: Identify what is on screen, spot any issues/errors/unread work, and provide clear next computer-use steps.',
    deviceContext ? `Device context: ${deviceContext}` : '',
    'Be concrete and accurate to what is actually visible. Do not invent UI elements that are not shown.',
  ]
    .filter(Boolean)
    .join('\n');

  const ai = getGeminiClient();

  const runWithModel = async (modelName: string) =>
    ai.models.generateContent({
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
        responseMimeType: 'application/json',
        responseSchema: MONITOR_RESPONSE_SCHEMA,
      },
    });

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
  };
}
