import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAttachmentTextContext,
  buildLocalMultimodalPayload,
  buildMultimodalUserParts,
  classifyAttachmentKind,
  DEFAULT_ATTACHMENT_ONLY_PROMPT,
  formatAttachmentSize,
  MAX_CHAT_ATTACHMENTS,
  sanitizeChatAttachments,
  stripBase64DataPrefix,
  toAttachmentRefs,
} from './chatAttachments';

test('classifyAttachmentKind distinguishes images, pdfs, audio, code/text, and svg', () => {
  assert.equal(classifyAttachmentKind('screenshot.png', 'image/png'), 'image');
  assert.equal(classifyAttachmentKind('photo.jpg', 'image/jpeg'), 'image');
  assert.equal(classifyAttachmentKind('spec.pdf', 'application/pdf'), 'pdf');
  assert.equal(classifyAttachmentKind('voice.wav', 'audio/wav'), 'audio');
  assert.equal(classifyAttachmentKind('app.tsx', ''), 'text');
  assert.equal(classifyAttachmentKind('icon.svg', 'image/svg+xml'), 'text');
  assert.equal(classifyAttachmentKind('archive.zip', 'application/zip'), 'binary');
});

test('stripBase64DataPrefix removes data URL header and whitespace', () => {
  assert.equal(stripBase64DataPrefix('data:image/png;base64,iVBOR w0KG=='), 'iVBORw0KG==');
  assert.equal(stripBase64DataPrefix('  SGVsbG8=  '), 'SGVsbG8=');
});

test('formatAttachmentSize produces clean human-readable labels', () => {
  assert.equal(formatAttachmentSize(512), '512 B');
  assert.equal(formatAttachmentSize(2048), '2.0 KB');
  assert.equal(formatAttachmentSize(15 * 1024), '15 KB');
  assert.equal(formatAttachmentSize(2.5 * 1024 * 1024), '2.5 MB');
});

test('sanitizeChatAttachments enforces max count, strips data prefix, and drops invalid payloads', () => {
  const raw = [
    {
      id: 'a1',
      name: 'photo.jpg',
      mimeType: 'image/jpg',
      sizeBytes: 1024,
      base64Data: 'data:image/jpeg;base64,AAAA',
      previewDataUrl: 'data:image/jpeg;base64,BBBB',
    },
    { id: 'empty', name: 'empty.png', mimeType: 'image/png', sizeBytes: 10 },
    ...Array.from({ length: 10 }, (_, idx) => ({
      id: `t_${idx}`,
      name: `file_${idx}.ts`,
      mimeType: 'text/typescript',
      sizeBytes: 100,
      textContent: `export const x${idx} = ${idx};`,
    })),
  ];

  const sanitized = sanitizeChatAttachments(raw);
  assert.equal(sanitized.length, MAX_CHAT_ATTACHMENTS);
  assert.equal(sanitized[0].mimeType, 'image/jpeg');
  assert.equal(sanitized[0].base64Data, 'AAAA');
  assert.equal(sanitized[0].kind, 'image');
});

test('toAttachmentRefs strips heavy base64Data & textContent while keeping lightweight previews', () => {
  const refs = toAttachmentRefs([
    {
      id: 'att_1',
      name: 'ui.png',
      mimeType: 'image/png',
      sizeBytes: 12000,
      kind: 'image',
      base64Data: 'HEAVY_BASE64_PAYLOAD',
      previewDataUrl: 'data:image/jpeg;base64,THUMB',
    },
    {
      id: 'att_2',
      name: 'notes.md',
      mimeType: 'text/markdown',
      sizeBytes: 500,
      kind: 'text',
      textContent: '# Hello world',
    },
  ]);

  assert.ok(refs);
  assert.equal(refs.length, 2);
  assert.equal('base64Data' in refs[0], false);
  assert.equal('textContent' in refs[1], false);
  assert.equal(refs[0].previewDataUrl, 'data:image/jpeg;base64,THUMB');
});

test('buildMultimodalUserParts creates Gemini inlineData parts + text attachment blocks', () => {
  const parts = buildMultimodalUserParts({
    prompt: '',
    referenceUrls: ['https://example.com/docs'],
    attachments: [
      {
        id: '1',
        name: 'mockup.png',
        mimeType: 'image/png',
        sizeBytes: 4200,
        kind: 'image',
        base64Data: 'PNGDATA',
      },
      {
        id: '2',
        name: 'data.json',
        mimeType: 'application/json',
        sizeBytes: 120,
        kind: 'text',
        textContent: '{"ok":true}',
      },
    ],
  });

  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], {
    inlineData: { mimeType: 'image/png', data: 'PNGDATA' },
  });
  assert.ok(parts[1].text?.includes(DEFAULT_ATTACHMENT_ONLY_PROMPT));
  assert.ok(parts[1].text?.includes('### Attached File: data.json'));
  assert.ok(parts[1].text?.includes('{"ok":true}'));
  assert.ok(parts[1].text?.includes('https://example.com/docs'));
});

test('buildLocalMultimodalPayload prepares Ollama images, OpenAI image URLs, and text blocks', () => {
  const payload = buildLocalMultimodalPayload({
    prompt: 'Describe this screenshot and review the PDF',
    attachments: [
      {
        id: '1',
        name: 'screen.png',
        mimeType: 'image/png',
        sizeBytes: 5000,
        kind: 'image',
        base64Data: 'IMG64',
      },
      {
        id: '2',
        name: 'report.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 8000,
        kind: 'pdf',
        base64Data: 'PDF64',
      },
    ],
  });

  assert.deepEqual(payload.ollamaImages, ['IMG64']);
  assert.deepEqual(payload.openaiImageUrls, ['data:image/png;base64,IMG64']);
  assert.ok(payload.unsupportedNotice?.includes('report.pdf'));
  assert.ok(payload.textPrompt.includes('Describe this screenshot'));

  const ctx = buildAttachmentTextContext([
    {
      id: '3',
      name: 'hello.txt',
      mimeType: 'text/plain',
      sizeBytes: 11,
      kind: 'text',
      textContent: 'hello world',
    },
  ]);
  assert.ok(ctx.includes('hello world'));
});
