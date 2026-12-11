import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompactLocalChatMessages,
  buildConnectionTroubleshootingGuide,
  buildProviderEndpoints,
  classifyLocalNetworkPermission,
  extractThinkBlocks,
  formatLocalLlmConnectionHint,
  getAlternateLoopbackUrl,
  getModelDownloadInfo,
  LOCAL_LLM_PROVIDERS,
  normalizeDiscoveredModels,
  parseFallbackToolCalls,
  parseOllamaNativeChatResponse,
  parseOllamaStreamLine,
  parseOpenAiSseLine,
  selectBestInstalledModel,
  shouldUseLocalServerProxy,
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
  assert.ok(ffGuide.summary.includes('HTTPS-Only'));
});

test('shouldUseLocalServerProxy allows loopback-to-loopback only and blocks cloud origins or remote targets', () => {
  assert.equal(shouldUseLocalServerProxy('localhost', 'http://127.0.0.1:11434'), true);
  assert.equal(shouldUseLocalServerProxy('127.0.0.1', 'http://localhost:1234/v1'), true);
  assert.equal(shouldUseLocalServerProxy('www.agentkova.com', 'http://127.0.0.1:11434'), false);
  assert.equal(shouldUseLocalServerProxy('localhost', 'https://api.example.com/v1'), false);
  assert.equal(shouldUseLocalServerProxy('localhost', 'http://169.254.169.254/latest'), false);
});

test('selectBestInstalledModel keeps exact match or auto-selects best installed local model', () => {
  const models = [
    { id: 'nomic-embed-text:latest', name: 'nomic-embed-text:latest', provider: 'ollama' as const },
    { id: 'qwen2.5-coder:7b', name: 'qwen2.5-coder:7b', provider: 'ollama' as const },
  ];
  assert.equal(selectBestInstalledModel('qwen2.5-coder:14b', models), 'qwen2.5-coder:7b');
  assert.equal(selectBestInstalledModel('nomic-embed-text:latest', models), 'nomic-embed-text:latest');
  assert.equal(selectBestInstalledModel('custom:latest', []), 'custom:latest');
});

test('parseOllamaNativeChatResponse extracts content, thinking, tool calls, and token counts', () => {
  const parsed = parseOllamaNativeChatResponse({
    message: {
      content: 'Hello from Ollama!',
      thinking: 'Quick check',
      tool_calls: [{ function: { name: 'code_list_files', arguments: {} } }],
    },
    prompt_eval_count: 42,
    eval_count: 15,
  });
  assert.equal(parsed.content, 'Hello from Ollama!');
  assert.equal(parsed.thinking, 'Quick check');
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].name, 'code_list_files');
  assert.equal(parsed.promptTokens, 42);
  assert.equal(parsed.outputTokens, 15);
});

test('formatLocalLlmConnectionHint tailors CORS and Firefox hints without contradicting 127.0.0.1', () => {
  const corsMsg = formatLocalLlmConnectionHint('ollama', 'http://127.0.0.1:11434', 'Failed to fetch', {
    diagnosisKind: 'cors_blocked',
  });
  assert.ok(corsMsg.includes('Ollama IS running'));
  assert.ok(corsMsg.includes('OLLAMA_ORIGINS'));

  const ffMsg = formatLocalLlmConnectionHint('ollama', 'http://127.0.0.1:11434', 'NetworkError', {
    diagnosisKind: 'firefox_https_blocked',
  });
  assert.ok(ffMsg.includes('Firefox'));
  assert.ok(ffMsg.includes('HTTPS-Only'));
});

test('formatLocalLlmConnectionHint clearly guides users when Ollama is connected with 0 models downloaded', () => {
  const emptyMsg = formatLocalLlmConnectionHint('ollama', 'http://localhost:11434', 'HTTP 404', {
    diagnosisKind: 'model_not_found',
    installedModels: [],
  });
  assert.ok(emptyMsg.includes('connected'));
  assert.ok(emptyMsg.includes('qwen2.5-coder:3b'));
  assert.ok(emptyMsg.includes('ollama pull qwen2.5-coder:3b'));

  const ollamaProvider = LOCAL_LLM_PROVIDERS.find((p) => p.id === 'ollama');
  assert.ok(ollamaProvider?.modelDownloadCatalog.some((m) => m.id === 'qwen2.5-coder:3b'));
});

test('classifyLocalNetworkPermission and local_network_permission_blocked guide handle Chrome/Edge loopback permission', () => {
  assert.equal(classifyLocalNetworkPermission(['granted', 'granted']), 'granted');
  assert.equal(classifyLocalNetworkPermission(['prompt', 'granted']), 'prompt');
  assert.equal(classifyLocalNetworkPermission(['denied', 'prompt']), 'denied');
  assert.equal(classifyLocalNetworkPermission([null, undefined]), 'unsupported');

  const hint = formatLocalLlmConnectionHint('ollama', 'http://127.0.0.1:11434', 'Failed to fetch', {
    diagnosisKind: 'local_network_permission_blocked',
  });
  assert.ok(hint.includes('Local Network Access'));
  assert.ok(hint.includes('Local network access'));

  const guide = buildConnectionTroubleshootingGuide({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    kind: 'local_network_permission_blocked',
    env: { isInIframe: false, isHttpsOrigin: true, origin: 'https://www.agentkova.com', browserName: 'chrome' },
  });
  assert.ok(guide.headline.includes('Local Network Access'));
  assert.ok(guide.steps[0].detail.includes('Local network access'));
});

test('parseOllamaStreamLine and parseOpenAiSseLine decode streaming chunks and final metrics cleanly', () => {
  const delta = parseOllamaStreamLine(
    JSON.stringify({ message: { role: 'assistant', content: 'Hello ' }, done: false }),
  );
  assert.equal(delta?.contentDelta, 'Hello ');
  assert.equal(delta?.done, false);

  const doneChunk = parseOllamaStreamLine(
    JSON.stringify({
      message: { role: 'assistant', content: 'world!' },
      done: true,
      prompt_eval_count: 24,
      eval_count: 12,
      eval_duration: 1_000_000_000,
    }),
  );
  assert.equal(doneChunk?.done, true);
  assert.equal(doneChunk?.promptTokens, 24);
  assert.equal(doneChunk?.outputTokens, 12);
  assert.equal(doneChunk?.evalDurationNs, 1_000_000_000);

  const sseDelta = parseOpenAiSseLine(
    'data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}',
  );
  assert.equal(sseDelta?.contentDelta, 'Hi');
  assert.equal(sseDelta?.done, false);

  const sseDone = parseOpenAiSseLine('data: [DONE]');
  assert.equal(sseDone?.done, true);
});

test('buildCompactLocalChatMessages caps SOUL.md, history turns, num_ctx, and sets keep_alive=30m', () => {
  const hugeSoul = 'A'.repeat(4000);
  const longHistory = Array.from({ length: 12 }, (_, idx) => ({
    role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `msg-${idx}-` + 'x'.repeat(2000),
  }));
  const res = buildCompactLocalChatMessages({
    soulMarkdown: hugeSoul,
    prompt: 'what tasks can you do?',
    history: longHistory,
    thinkingLevel: 'LOW',
  });
  assert.equal(res.keepAlive, '30m');
  assert.equal(res.numPredict, 512);
  assert.ok(res.messages[0].content.length <= 850);
  // 1 system + 6 recent history + 1 user = 8 messages max
  assert.equal(res.messages.length, 8);
  assert.ok(res.messages[1].content.includes('[truncated for fast local inference]'));
});

test('Amazon Ergo provider preset, download lookup, connection hint, and SSE reasoning fallback work cleanly', () => {
  const ergoPreset = LOCAL_LLM_PROVIDERS.find((p) => p.id === 'ergo');
  assert.ok(ergoPreset, 'ergo provider should exist in LOCAL_LLM_PROVIDERS');
  assert.equal(ergoPreset.downloadUrl, 'https://aws.amazon.com/products/ergo/');
  assert.equal(ergoPreset.modelsCatalogUrl, 'https://huggingface.co/Amazon-FMR/Ergo');

  const hfInfo = getModelDownloadInfo('ergo', 'Amazon-FMR/Ergo');
  assert.equal(hfInfo.downloadUrl, 'https://huggingface.co/Amazon-FMR/Ergo');
  assert.ok(hfInfo.pullCommand.includes('--tool-call-parser ergo'));
  assert.ok(hfInfo.pullCommand.includes('--reasoning-parser ergo'));

  const bedrockInfo = getModelDownloadInfo('ergo', 'global.amazon.ergo-1.0');
  assert.equal(bedrockInfo.downloadUrl, 'https://aws.amazon.com/products/ergo/');
  assert.ok(bedrockInfo.pullCommand.includes('litellm'));

  const offlineHint = formatLocalLlmConnectionHint('ergo', 'http://localhost:4000/v1', 'Failed to fetch');
  assert.ok(offlineHint.includes('Amazon Ergo'));
  assert.ok(offlineHint.includes('LiteLLM'));

  const sseReasoning = parseOpenAiSseLine(
    'data: {"choices":[{"delta":{"reasoning":"Checking edge case"},"finish_reason":null}]}',
  );
  assert.equal(sseReasoning?.thinkingDelta, 'Checking edge case');
});

