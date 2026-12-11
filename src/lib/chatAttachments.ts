import type { ChatAttachment, ChatAttachmentKind, ChatAttachmentRef } from './types';

export const MAX_CHAT_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4 MB raw file cap
export const MAX_TEXT_ATTACHMENT_CHARS = 80_000;
export const MAX_THUMBNAIL_DATA_URL_CHARS = 48_000;
export const DEFAULT_ATTACHMENT_ONLY_PROMPT =
  "Analyze the attached file(s) and address what's shown.";

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.mdx',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.conf',
  '.env',
  '.log',
  '.sql',
  '.graphql',
  '.gql',
  '.proto',
  '.xml',
  '.svg',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.py',
  '.rb',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.kts',
  '.swift',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.php',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.bat',
  '.cmd',
  '.dockerfile',
  '.gitignore',
]);

const TEXT_MIME_PREFIXES = ['text/'];
const TEXT_MIME_EXACT = new Set([
  'application/json',
  'application/ld+json',
  'application/xml',
  'application/xhtml+xml',
  'application/javascript',
  'application/x-javascript',
  'application/typescript',
  'application/x-typescript',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/sql',
  'application/csv',
  'application/x-sh',
  'image/svg+xml',
]);

const INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const INLINE_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/webm',
  'audio/mp4',
]);

export function getFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

export function isTextLikeFile(filename: string, mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase().split(';')[0];
  if (TEXT_MIME_EXACT.has(mime) || TEXT_MIME_PREFIXES.some((p) => mime.startsWith(p))) {
    return true;
  }
  const ext = getFileExtension(filename);
  if (TEXT_EXTENSIONS.has(ext)) return true;
  const lowerName = filename.trim().toLowerCase();
  return lowerName === 'dockerfile' || lowerName === 'makefile' || lowerName === 'readme';
}

export function classifyAttachmentKind(filename: string, mimeType: string): ChatAttachmentKind {
  const mime = mimeType.trim().toLowerCase().split(';')[0];
  if (isTextLikeFile(filename, mime)) return 'text';
  if (INLINE_IMAGE_MIMES.has(mime) || (mime.startsWith('image/') && mime !== 'image/svg+xml')) {
    return 'image';
  }
  if (mime === 'application/pdf' || getFileExtension(filename) === '.pdf') {
    return 'pdf';
  }
  if (INLINE_AUDIO_MIMES.has(mime) || mime.startsWith('audio/')) {
    return 'audio';
  }
  return 'binary';
}

export function normalizeMimeType(filename: string, mimeType: string): string {
  const clean = mimeType.trim().toLowerCase().split(';')[0];
  if (clean === 'image/jpg') return 'image/jpeg';
  if (clean) return clean;
  const ext = getFileExtension(filename);
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.json') return 'application/json';
  if (ext === '.md' || ext === '.markdown') return 'text/markdown';
  if (ext === '.csv') return 'text/csv';
  if (ext === '.svg') return 'image/svg+xml';
  if (isTextLikeFile(filename, '')) return 'text/plain';
  return 'application/octet-stream';
}

export function stripBase64DataPrefix(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  }
  return trimmed.replace(/\s+/g, '');
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function sanitizeChatAttachments(raw: unknown): ChatAttachment[] {
  if (!Array.isArray(raw)) return [];
  const results: ChatAttachment[] = [];

  for (const item of raw) {
    if (results.length >= MAX_CHAT_ATTACHMENTS) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<ChatAttachment>;
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim().slice(0, 180)
        : `attachment_${results.length + 1}`;
    const mimeType = normalizeMimeType(
      name,
      typeof rec.mimeType === 'string' ? rec.mimeType : '',
    );
    const kind = classifyAttachmentKind(name, mimeType);
    const sizeBytes =
      typeof rec.sizeBytes === 'number' && Number.isFinite(rec.sizeBytes) && rec.sizeBytes >= 0
        ? Math.min(rec.sizeBytes, MAX_ATTACHMENT_BYTES * 2)
        : 0;

    const textContent =
      typeof rec.textContent === 'string' && rec.textContent.length > 0
        ? rec.textContent.slice(0, MAX_TEXT_ATTACHMENT_CHARS)
        : undefined;

    const cleanBase64 =
      typeof rec.base64Data === 'string' && rec.base64Data.trim().length > 0
        ? stripBase64DataPrefix(rec.base64Data)
        : undefined;

    // Approx decoded size check (~6 MB base64 char limit for 4 MB raw binary)
    if (cleanBase64 && cleanBase64.length > 6_000_000) continue;
    if (!textContent && !cleanBase64) continue;

    const previewDataUrl =
      typeof rec.previewDataUrl === 'string' &&
      rec.previewDataUrl.startsWith('data:image/') &&
      rec.previewDataUrl.length <= MAX_THUMBNAIL_DATA_URL_CHARS
        ? rec.previewDataUrl
        : undefined;

    results.push({
      id:
        typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim().slice(0, 64)
          : `att_${results.length + 1}`,
      name,
      mimeType,
      sizeBytes,
      kind,
      base64Data: cleanBase64,
      textContent,
      previewDataUrl,
    });
  }

  return results;
}

export function toAttachmentRefs(attachments?: ChatAttachment[]): ChatAttachmentRef[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map((att) => ({
    id: att.id,
    name: att.name,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes,
    kind: att.kind,
    previewDataUrl:
      att.previewDataUrl && att.previewDataUrl.length <= MAX_THUMBNAIL_DATA_URL_CHARS
        ? att.previewDataUrl
        : undefined,
  }));
}

export function buildAttachmentTextContext(attachments?: ChatAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  const blocks: string[] = [];

  for (const att of attachments) {
    if (att.textContent) {
      blocks.push(
        `### Attached File: ${att.name} (${att.mimeType}, ${formatAttachmentSize(att.sizeBytes)})\n\`\`\`\n${att.textContent.slice(0, MAX_TEXT_ATTACHMENT_CHARS)}\n\`\`\``,
      );
    } else if (att.kind === 'binary' || !att.base64Data) {
      blocks.push(
        `- Attached binary file: ${att.name} (${att.mimeType}, ${formatAttachmentSize(att.sizeBytes)})`,
      );
    }
  }

  if (blocks.length === 0) return '';
  return `[Attached File Contents]\n${blocks.join('\n\n')}`;
}

export interface MultimodalPromptPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

/**
 * Builds @google/genai compatible `Content.parts` for a user turn with text, URLs, and attachments.
 */
export function buildMultimodalUserParts(params: {
  prompt: string;
  referenceUrls?: string[];
  attachments?: ChatAttachment[];
}): MultimodalPromptPart[] {
  const parts: MultimodalPromptPart[] = [];
  const safeAttachments = sanitizeChatAttachments(params.attachments);

  for (const att of safeAttachments) {
    if (
      att.base64Data &&
      (att.kind === 'image' || att.kind === 'pdf' || att.kind === 'audio')
    ) {
      parts.push({
        inlineData: {
          mimeType: att.mimeType,
          data: att.base64Data,
        },
      });
    }
  }

  const sections: string[] = [];
  const trimmedPrompt = params.prompt.trim();
  if (trimmedPrompt) {
    sections.push(trimmedPrompt);
  } else if (safeAttachments.length > 0) {
    sections.push(DEFAULT_ATTACHMENT_ONLY_PROMPT);
  }

  const textAttachmentContext = buildAttachmentTextContext(safeAttachments);
  if (textAttachmentContext) {
    sections.push(textAttachmentContext);
  }

  if (params.referenceUrls && params.referenceUrls.length > 0) {
    sections.push(
      `[Attached Reference URLs to inspect via URL Context]\n${params.referenceUrls
        .map((u) => `- ${u}`)
        .join('\n')}`,
    );
  }

  parts.push({
    text: sections.join('\n\n') || DEFAULT_ATTACHMENT_ONLY_PROMPT,
  });

  return parts;
}

/**
 * Extracts raw base64 images & enriched prompt text for Local LLMs (Ollama / OpenAI-compatible vision).
 */
export function buildLocalMultimodalPayload(params: {
  prompt: string;
  attachments?: ChatAttachment[];
}): {
  textPrompt: string;
  ollamaImages: string[];
  openaiImageUrls: string[];
  unsupportedNotice?: string;
} {
  const safeAttachments = sanitizeChatAttachments(params.attachments);
  const textContext = buildAttachmentTextContext(safeAttachments);
  const ollamaImages: string[] = [];
  const openaiImageUrls: string[] = [];
  const nonImageBinaries: string[] = [];

  for (const att of safeAttachments) {
    if (att.kind === 'image' && att.base64Data) {
      ollamaImages.push(att.base64Data);
      openaiImageUrls.push(`data:${att.mimeType};base64,${att.base64Data}`);
    } else if (!att.textContent) {
      nonImageBinaries.push(`${att.name} (${att.mimeType})`);
    }
  }

  const trimmed = params.prompt.trim() || (safeAttachments.length > 0 ? DEFAULT_ATTACHMENT_ONLY_PROMPT : '');
  const parts = [trimmed];
  if (textContext) parts.push(textContext);
  if (nonImageBinaries.length > 0) {
    parts.push(
      `[Attached Non-Text Binary Files]\n${nonImageBinaries.map((n) => `- ${n}`).join('\n')}\n(Note: Local LLM text/vision runtime cannot decode PDF/audio binary bytes directly; switch to Gemini 4 Cloud for native PDF/audio understanding.)`,
    );
  }

  return {
    textPrompt: parts.filter(Boolean).join('\n\n'),
    ollamaImages,
    openaiImageUrls,
    unsupportedNotice:
      nonImageBinaries.length > 0
        ? `Local LLM received metadata only for ${nonImageBinaries.join(', ')}. Switch to Gemini 4 Cloud to analyze PDFs/audio natively.`
        : undefined,
  };
}

// ============================================================================
// Browser-only File & Image Conversion Helpers
// ============================================================================

function makeAttachmentId(): string {
  return `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read file data.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file.'));
    reader.readAsDataURL(blob);
  });
}

async function createImageThumbnailDataUrl(sourceDataUrl: string): Promise<string | undefined> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return sourceDataUrl.length <= MAX_THUMBNAIL_DATA_URL_CHARS ? sourceDataUrl : undefined;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 160;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(sourceDataUrl.length <= MAX_THUMBNAIL_DATA_URL_CHARS ? sourceDataUrl : undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const jpeg = canvas.toDataURL('image/jpeg', 0.78);
        resolve(jpeg.length <= MAX_THUMBNAIL_DATA_URL_CHARS ? jpeg : undefined);
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = sourceDataUrl;
  });
}

export async function readBrowserFileAsAttachment(file: File): Promise<ChatAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(
      `"${file.name}" is ${formatAttachmentSize(file.size)}, which exceeds the 4 MB per-file limit.`,
    );
  }

  const mimeType = normalizeMimeType(file.name, file.type || '');
  const kind = classifyAttachmentKind(file.name, mimeType);
  const id = makeAttachmentId();

  if (kind === 'text') {
    const rawText = await file.text();
    const truncated =
      rawText.length > MAX_TEXT_ATTACHMENT_CHARS
        ? `${rawText.slice(0, MAX_TEXT_ATTACHMENT_CHARS)}\n\n…[truncated at 80,000 characters]`
        : rawText;
    return {
      id,
      name: file.name,
      mimeType,
      sizeBytes: file.size,
      kind,
      textContent: truncated,
    };
  }

  const dataUrl = await readBlobAsDataUrl(file);
  const base64Data = stripBase64DataPrefix(dataUrl);
  const previewDataUrl =
    kind === 'image' ? await createImageThumbnailDataUrl(dataUrl) : undefined;

  return {
    id,
    name: file.name,
    mimeType,
    sizeBytes: file.size,
    kind,
    base64Data,
    previewDataUrl,
  };
}

export async function collectAttachmentsFromFiles(
  files: FileList | File[],
  existingCount = 0,
): Promise<{ accepted: ChatAttachment[]; errors: string[] }> {
  const list = Array.from(files);
  const remainingSlots = Math.max(0, MAX_CHAT_ATTACHMENTS - existingCount);
  const accepted: ChatAttachment[] = [];
  const errors: string[] = [];

  if (remainingSlots === 0 && list.length > 0) {
    errors.push(`Maximum ${MAX_CHAT_ATTACHMENTS} files can be attached per message.`);
    return { accepted, errors };
  }

  if (list.length > remainingSlots) {
    errors.push(
      `Only the first ${remainingSlots} file${remainingSlots === 1 ? '' : 's'} fit (max ${MAX_CHAT_ATTACHMENTS} per message).`,
    );
  }

  for (const file of list.slice(0, remainingSlots)) {
    try {
      const att = await readBrowserFileAsAttachment(file);
      accepted.push(att);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Could not attach "${file.name}".`);
    }
  }

  return { accepted, errors };
}

export async function dataUrlToImageAttachment(
  dataUrl: string,
  name = `camera_${new Date().toISOString().replace(/[:.]/g, '-')}.png`,
): Promise<ChatAttachment> {
  const base64Data = stripBase64DataPrefix(dataUrl);
  const mimeMatch = /^data:([^;]+);base64,/i.exec(dataUrl);
  const mimeType = normalizeMimeType(name, mimeMatch?.[1] ?? 'image/png');
  const approxBytes = Math.round((base64Data.length * 3) / 4);
  const previewDataUrl = await createImageThumbnailDataUrl(dataUrl);

  return {
    id: makeAttachmentId(),
    name,
    mimeType,
    sizeBytes: approxBytes,
    kind: 'image',
    base64Data,
    previewDataUrl,
  };
}
