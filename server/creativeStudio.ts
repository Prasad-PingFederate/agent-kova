import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  extractUsageMetadata,
  FALLBACK_FREE_MODEL,
  getGeminiClient,
  isQuotaExceededError,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { getGeminiOrGoogleApiKey } from './secretsProxy.ts';
import {
  parsePodcastScript,
  sanitizeSvgMarkup,
  type TtsVoiceName,
} from '../src/lib/creativeHelpers.ts';

const FREE_TTS_LITE_MODEL = 'gemini-3.8-flash-lite-tts';
const FREE_TTS_PRO_MODEL = 'gemini-3.8-flash-tts';
const FREE_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

let cachedTtsAi: GoogleGenAI | null = null;

function getTtsClient(): GoogleGenAI {
  const apiKey = getGeminiOrGoogleApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY (or GOOGLE_API_KEY) is not configured on the server. Add your key in Settings > Secrets.',
    );
  }
  if (!cachedTtsAi) {
    cachedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsAi;
}

export async function generateSpeechTts(input: {
  text: string;
  voiceName?: TtsVoiceName;
  style?: string;
}): Promise<{
  audioDataUrl: string;
  modelUsed: string;
  voiceName: TtsVoiceName;
}> {
  const cleanText = input.text.trim().slice(0, 4000);
  if (!cleanText) {
    throw new Error('Provide text to synthesize into speech.');
  }
  const voiceName: TtsVoiceName =
    input.voiceName === 'Puck' ||
    input.voiceName === 'Charon' ||
    input.voiceName === 'Fenrir' ||
    input.voiceName === 'Zephyr'
      ? input.voiceName
      : 'Kore';

  assertWithinBudget();
  const ttsAi = getTtsClient();

  const partPayload: Record<string, unknown> = { text: cleanText };
  if (input.style?.trim()) {
    partPayload.speechMetadata = { style: input.style.trim().slice(0, 180) };
  }

  const response = await ttsAi.models.generateContent({
    model: FREE_TTS_LITE_MODEL,
    contents: [
      {
        role: 'user',
        parts: [partPayload as never],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Speech synthesis returned empty audio data.');
  }

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: FREE_TTS_LITE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  return {
    audioDataUrl: `data:audio/wav;base64,${base64Audio}`,
    modelUsed: FREE_TTS_LITE_MODEL,
    voiceName,
  };
}

export async function generatePodcastDialogueTts(input: {
  script: string;
  hostVoice?: TtsVoiceName;
  guestVoice?: TtsVoiceName;
  hostStyle?: string;
  guestStyle?: string;
}): Promise<{
  audioDataUrl: string;
  modelUsed: string;
  turnCount: number;
}> {
  const turns = parsePodcastScript(input.script);
  if (turns.length === 0) {
    throw new Error('Provide at least one line of dialogue for the dual-speaker podcast.');
  }

  const hostVoice: TtsVoiceName =
    input.hostVoice === 'Kore' ||
    input.hostVoice === 'Charon' ||
    input.hostVoice === 'Fenrir' ||
    input.hostVoice === 'Zephyr'
      ? input.hostVoice
      : 'Puck';
  const guestVoice: TtsVoiceName =
    input.guestVoice === 'Puck' ||
    input.guestVoice === 'Charon' ||
    input.guestVoice === 'Fenrir' ||
    input.guestVoice === 'Zephyr'
      ? input.guestVoice
      : 'Kore';

  assertWithinBudget();
  const ttsAi = getTtsClient();

  const parts = turns.map((turn) => ({
    text: `${turn.speaker}: ${turn.text}`,
    speechMetadata: {
      speaker: turn.speaker,
      style:
        turn.speaker === 'Alex'
          ? (input.hostStyle?.trim() || 'Enthusiastic, bright podcast host').slice(0, 140)
          : (input.guestStyle?.trim() || 'Curious, articulate analyst').slice(0, 140),
    },
  }));

  const response = await ttsAi.models.generateContent({
    model: FREE_TTS_PRO_MODEL,
    contents: [{ role: 'user', parts: parts as never }],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            {
              speaker: 'Alex',
              voiceConfig: { prebuiltVoiceConfig: { voiceName: hostVoice } },
            },
            {
              speaker: 'Sam',
              voiceConfig: { prebuiltVoiceConfig: { voiceName: guestVoice } },
            },
          ],
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Dual-speaker podcast synthesis returned empty audio.');
  }

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: FREE_TTS_PRO_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  return {
    audioDataUrl: `data:audio/wav;base64,${base64Audio}`,
    modelUsed: FREE_TTS_PRO_MODEL,
    turnCount: turns.length,
  };
}

export async function transcribeUploadedAudio(input: {
  audioBase64: string;
  mimeType: string;
  prompt?: string;
}): Promise<{
  transcript: string;
  modelUsed: string;
}> {
  const cleanBase64 = input.audioBase64.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!cleanBase64 || cleanBase64.length < 32) {
    throw new Error('Uploaded audio file is empty.');
  }
  if (cleanBase64.length > 10_000_000) {
    throw new Error('Audio clip exceeds maximum size (7 MB).');
  }

  const rawMime = (input.mimeType || 'audio/mp3').trim().toLowerCase().split(';')[0];
  if (!rawMime.startsWith('audio/')) {
    throw new Error('Only audio MIME types are supported for transcription.');
  }

  assertWithinBudget();
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: FREE_TRANSCRIBE_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: rawMime,
            data: cleanBase64,
          },
        },
        {
          text:
            input.prompt?.trim() ||
            'Transcribe this audio cleanly with punctuation and speaker breaks if multiple voices appear.',
        },
      ],
    },
  });

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: FREE_TRANSCRIBE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  return {
    transcript: (response.text ?? '').trim() || 'No speech detected in audio.',
    modelUsed: FREE_TRANSCRIBE_MODEL,
  };
}

export async function generateSvgArtwork(input: {
  prompt: string;
  style?: 'editorial' | 'technical' | 'minimal' | 'isometric';
  aspect?: '16:9' | '1:1' | '4:3';
}): Promise<{
  svgMarkup: string;
  modelUsed: string;
  width: number;
  height: number;
}> {
  const prompt = input.prompt.trim().slice(0, 1800);
  if (!prompt) {
    throw new Error('Describe the vector illustration or architecture diagram to generate.');
  }

  const dims =
    input.aspect === '1:1'
      ? { width: 800, height: 800 }
      : input.aspect === '4:3'
        ? { width: 960, height: 720 }
        : { width: 1200, height: 675 };

  const styleHint =
    input.style === 'technical'
      ? 'Clean precision systems/architecture diagram with rounded nodes, crisp arrows, grid alignment, and legible labels.'
      : input.style === 'isometric'
        ? 'Crisp isometric 2.5D geometric composition with layered planes and subtle linearGradients.'
        : input.style === 'minimal'
          ? 'Minimal Swiss geometric poster aesthetic with bold shapes, balanced negative space, and cohesive palette.'
          : 'Editorial magazine illustration with rich layered vector shapes, subtle gradients, lighting, and balanced composition.';

  assertWithinBudget();
  const ai = getGeminiClient();

  const systemInstruction = [
    'You are an expert SVG vector illustrator.',
    `Return ONLY a complete, valid, self-contained <svg viewBox="0 0 ${dims.width} ${dims.height}" ...>...</svg> markup block.`,
    'Do NOT include markdown explanations before or after.',
    'Do NOT include <script>, <foreignObject>, external image URLs, or inline event attributes.',
    `Visual style: ${styleHint}`,
  ].join('\n');

  const runModel = async (model: string) =>
    ai.models.generateContent({
      model,
      contents: `Create a high-craft SVG illustration for: ${prompt}`,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: model === FALLBACK_FREE_MODEL ? ThinkingLevel.MINIMAL : ThinkingLevel.MEDIUM,
        },
      },
    });

  let modelUsed = PRIMARY_FREE_MODEL;
  let response;
  try {
    response = await runModel(PRIMARY_FREE_MODEL);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      modelUsed = FALLBACK_FREE_MODEL;
      response = await runModel(FALLBACK_FREE_MODEL);
    } else {
      throw err;
    }
  }

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: modelUsed,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  const cleanSvg = sanitizeSvgMarkup(response.text ?? '');
  if (!cleanSvg) {
    throw new Error('Model did not return valid SVG markup. Try rephrasing the visual prompt.');
  }

  return {
    svgMarkup: cleanSvg,
    modelUsed,
    width: dims.width,
    height: dims.height,
  };
}
