import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConnectionTroubleshootingGuide,
  buildProviderEndpoints,
  extractThinkBlocks,
  formatLocalLlmConnectionHint,
  getAlternateLoopbackUrl,
  getModelDownloadInfo,
  LOCAL_LLM_PROVIDERS,
  normalizeDiscoveredModels,
  parseFallbackToolCalls,
  validateLocalLlmBaseUrl,
} from './localLlm.ts';

test('validateLocalLlmBaseUrl accepts localhost/https and rejects unsafe schemes or credentials', () => {
  const ok1 = validateLocalLlmBaseUrl('http://localhost:11434///');
  assert.equal(ok1.ok, true);
  if (ok1.ok) assert.equal(ok1.url, 'http://localhost:11434');

  const ok2 = validateLocalLlmBaseUrl('https://llm.internal.example/v1/');
  assert.equal(ok2.ok, true);
  if (ok2.ok) assert.equal(ok2.url, 'https://llm.internal.example/v1');

  const badScheme = validateLocalLlmBaseUrl('javascript:alert(1)');
  assert.equal(badScheme.ok, false);

  const badCreds = validateLocalLlmBaseUrl('http://user:pass@localhost:11434');
  assert.equal(badCreds.ok, false);
});

test('buildProviderEndpoints resolves Ollama and OpenAI-compatible URLs accurately', () => {
  const ollama = buildProviderEndpoints('ollama', 'http://localhost:11434/');
  assert.equal(ollama.modelsUrl, 'http://localhost:11434/api/tags');
  assert.equal(ollama.openaiChatUrl, 'http://localhost:11434/v1/chat/completions');
  assert.equal(ollama.ollamaChatUrl, 'http://localhost:11434/api/chat');
  assert.equal(ollama.ollamaPullUrl, 'http://localhost:11434/api/pull');

  const lm = buildProviderEndpoints('lmstudio', 'http://localhost:1234');
  assert.equal(lm.modelsUrl, 'http://localhost:1234/v1/models');
  assert.equal(lm.openaiChatUrl, 'http://localhost:1234/v1/chat/completions');
});

test('normalizeDiscoveredModels parses both Ollama /api/tags and OpenAI /v1/models payloads', () => {
  const ollamaModels = normalizeDiscoveredModels('ollama', {
    models: [
      {
        name: 'qwen2.5-coder:14b',
        size: 9_000_000_000,
        details: { parameter_size: '14.8B', quantization_level: 'Q4_K_M', family: 'qwen2' },
      },
      { name: 'qwen2.5-coder:14b' }, // duplicate
    ],
  });
  assert.equal(ollamaModels.length, 1);
  assert.equal(ollamaModels[0].id, 'qwen2.5-coder:14b');
  assert.equal(ollamaModels[0].parameterSize, '14.8B');
  assert.equal(ollamaModels[0].quantization, 'Q4_K_M');

  const openaiModels = normalizeDiscoveredModels('lmstudio', {
    data: [{ id: 'deepseek-r1-distill-qwen-14b' }, { id: 'devstral-small' }],
  });
  assert.equal(openaiModels.length, 2);
  assert.equal(openaiModels[1].id, 'devstral-small');
});

test('extractThinkBlocks cleanly separates DeepSeek-R1 reasoning tags from final answer', () => {
  const raw = '<think>First check edge case x=0.\nThen patch file.</think>\nPatched `src/index.ts` cleanly.';
  const res = extractThinkBlocks(raw);
  assert.equal(res.cleanText, 'Patched `src/index.ts` cleanly.');
  assert.ok(res.thinkingTrace?.includes('First check edge case'));
});

test('parseFallbackToolCalls extracts kova_tool fences and Qwen <tool_call> blocks cleanly', () => {
  const allowed = new Set(['code_read_file', 'code_edit_patch']);
  const output = [
    'Let me inspect the file first.',
    '```kova_tool',
    '{"tool":"code_read_file","args":{"path":"src/index.ts"}}',
    '```',
    '<tool_call>{"name":"code_edit_patch","arguments":{"path":"src/index.ts","targetContent":"a","replacementContent":"b"}}</tool_call>',
  ].join('\n');

  const parsed = parseFallbackToolCalls(output, allowed);
  assert.equal(parsed.toolCalls.length, 2);
  assert.equal(parsed.toolCalls[0].name, 'code_read_file');
  assert.equal(parsed.toolCalls[0].args.path, 'src/index.ts');
  assert.equal(parsed.toolCalls[1].name, 'code_edit_patch');
  assert.equal(parsed.toolCalls[1].args.replacementContent, 'b');
  assert.equal(parsed.remainingText, 'Let me inspect the file first.');
});

test('formatLocalLlmConnectionHint provides Ollama CORS instructions on Failed to fetch', () => {
  const hint = formatLocalLlmConnectionHint('ollama', 'http://localhost:11434', 'TypeError: Failed to fetch');
  assert.ok(hint.includes('OLLAMA_ORIGINS'));
});

test('all local LLM providers and models expose valid https download URLs and pull commands', () => {
  for (const p of LOCAL_LLM_PROVIDERS) {
    assert.ok(p.downloadUrl.startsWith('https://'), `${p.id} missing https downloadUrl`);
    assert.ok(p.modelsCatalogUrl.startsWith('https://'), `${p.id} missing https modelsCatalogUrl`);
    assert.ok(p.modelDownloadCatalog.length > 0, `${p.id} should have modelDownloadCatalog entries`);
    for (const m of p.modelDownloadCatalog) {
      assert.ok(m.downloadUrl.startsWith('https://'), `${p.id}/${m.id} missing https downloadUrl`);
      assert.ok(m.pullCommand.length > 0, `${p.id}/${m.id} missing pullCommand`);
    }
  }

  const customOllama = getModelDownloadInfo('ollama', 'qwen3:8b');
  assert.equal(customOllama.downloadUrl, 'https://ollama.com/library/qwen3');
  assert.equal(customOllama.pullCommand, 'ollama pull qwen3:8b');

  const customHf = getModelDownloadInfo('vllm', 'Qwen/Qwen3-Coder-30B-A3B');
  assert.equal(customHf.downloadUrl, 'https://huggingface.co/Qwen/Qwen3-Coder-30B-A3B');
  assert.ok(customHf.pullCommand.includes('vllm serve'));
});

test('getAlternateLoopbackUrl swaps localhost and 127.0.0.1 cleanly', () => {
  assert.equal(getAlternateLoopbackUrl('http://localhost:11434'), 'http://127.0.0.1:11434');
  assert.equal(getAlternateLoopbackUrl('http://127.0.0.1:1234/v1'), 'http://localhost:1234/v1');
  assert.equal(getAlternateLoopbackUrl('https://llm.example.com/v1'), null);
});

test('buildConnectionTroubleshootingGuide returns tailored instructions for CORS, iframe, and Firefox', () => {
  const corsGuide = buildConnectionTroubleshootingGuide({
    provider: 'ollama',
    baseUrl: 'http://localhost:11434',
    kind: 'cors_blocked',
    env: { isInIframe: false, isHttpsOrigin: true, origin: 'https://www.agentkova.com', browserName: 'chrome' },
  });
  assert.ok(corsGuide.headline.includes('CORS'));
  assert.ok(corsGuide.steps[0].command?.includes('Stop-Process'));

  const ffGuide = buildConnectionTroubleshootingGuide({
    provider: 'ollama',
    baseUrl: 'http://localhost:11434',
    kind: 'firefox_https_blocked',
    env: { isInIframe: false, isHttpsOrigin: true, origin: 'https://www.agentkova.com', browserName: 'firefox' },
  });
  assert.ok(ffGuide.headline.includes('Firefox'));
});


