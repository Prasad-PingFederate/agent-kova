import { Type } from '@google/genai';
import {
  MAX_MINI_HTML_BYTES,
  VALID_MINI_CATEGORIES,
  type MiniCategory,
} from '../src/lib/miniSandbox.ts';
import {
  extractUsageMetadata,
  FALLBACK_FREE_MODEL,
  getGeminiClient,
  isQuotaExceededError,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';

export interface MiniGenerateRequest {
  prompt: string;
  existingHtml?: string;
  existingName?: string;
}

export interface MiniGenerateResponse {
  name: string;
  description: string;
  category: MiniCategory;
  html: string;
  modelUsed: string;
  durationMs: number;
}

const MINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    name: {
      type: Type.STRING,
      description: 'Short, crisp display title for this Mini app (3-6 words, max 60 chars).',
    },
    description: {
      type: Type.STRING,
      description: 'One-sentence plain description of what the user can do with this Mini app.',
    },
    category: {
      type: Type.STRING,
      description: 'One of: productivity, calculator, learning, developer, custom.',
    },
    html: {
      type: Type.STRING,
      description:
        'Complete, self-contained HTML5 document with inline <style> and inline <script> (no external CDN URLs, no fetch calls, no alert/confirm dialogs). Clean modern UI supporting responsive layouts.',
    },
  },
  required: ['name', 'description', 'category', 'html'],
};

const SYSTEM_INSTRUCTIONS = `You are Kova Mini Builder, an expert interactive micro-app engineer.
Generate a complete, single-file, self-contained HTML5 interactive Mini-App that runs offline inside a strict browser sandbox.

STRICT RULES:
1. ZERO external dependencies: Do NOT reference external CDNs, Google Fonts, external scripts, or external images. Use clean system sans/mono fonts, inline <style>, inline <script>, and inline SVGs.
2. ZERO network calls or browser popups: Never use fetch(), XMLHttpRequest, window.open(), alert(), confirm(), or prompt(). Keep all state interactive in memory.
3. Make it genuinely useful, responsive, and polished: Use clean neutral light styling (#F8FAFC background, #FFFFFF cards, #0F172A text, #1D4ED8 accent, 1px #E2E8F0 borders, generous padding, clear inputs/sliders/buttons, live calculated outputs).
4. Ensure all JavaScript uses safe DOM manipulation (textContent, createElement, addEventListener) and works immediately on load without errors.`;

export async function generateMiniApp(
  req: MiniGenerateRequest,
): Promise<MiniGenerateResponse> {
  const startedAt = Date.now();
  const prompt = (req.prompt ?? '').trim();
  if (!prompt) {
    throw new Error('Describe the Mini app you want Kova to build.');
  }
  if (prompt.length > 4000) {
    throw new Error('Mini prompt must be 4,000 characters or fewer.');
  }

  const existingHtml =
    typeof req.existingHtml === 'string' && req.existingHtml.trim()
      ? req.existingHtml.trim().slice(0, 90_000)
      : '';

  const userPrompt = existingHtml
    ? `Modify and upgrade the existing Mini app "${req.existingName || 'Current Mini'}" according to this request:\n${prompt}\n\nExisting HTML:\n${existingHtml}`
    : `Build an interactive, self-contained Mini app for:\n${prompt}`;

  assertWithinBudget();
  const ai = getGeminiClient();

  const runWithModel = async (modelName: string) =>
    ai.models.generateContent({
      model: modelName,
      contents: userPrompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTIONS,
        responseMimeType: 'application/json',
        responseSchema: MINI_SCHEMA,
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

  const tokenUsage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: usedModel,
    promptTokens: tokenUsage.promptTokens,
    outputTokens: tokenUsage.outputTokens,
    thoughtTokens: tokenUsage.thoughtTokens,
  });

  const rawText = (response.text ?? '{}').trim();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('Mini builder returned an unexpected format. Please retry with a clearer description.');
  }

  const html = typeof parsed.html === 'string' ? parsed.html.trim().slice(0, MAX_MINI_HTML_BYTES) : '';
  if (!html) {
    throw new Error('Mini builder returned empty HTML output.');
  }

  const rawCategory = typeof parsed.category === 'string' ? parsed.category.toLowerCase() : 'custom';
  const category: MiniCategory = VALID_MINI_CATEGORIES.includes(rawCategory as MiniCategory)
    ? (rawCategory as MiniCategory)
    : 'custom';

  return {
    name:
      typeof parsed.name === 'string' && parsed.name.trim()
        ? parsed.name.trim().slice(0, 100)
        : 'Custom Kova Mini',
    description:
      typeof parsed.description === 'string' && parsed.description.trim()
        ? parsed.description.trim().slice(0, 260)
        : prompt.slice(0, 180),
    category,
    html,
    modelUsed: usedModel,
    durationMs: Math.max(1, Date.now() - startedAt),
  };
}
