import dns from 'node:dns/promises';
import net from 'node:net';
import {
  isAllowedSecretEnvName,
  isHostAllowedForSecretEnv,
  KNOWN_SECRET_PROVIDERS,
  maskSecretOccurrences,
  sanitizeProxyHeaderName,
  type SecretAuthMode,
  type SecretStatusItem,
} from '../src/lib/secretsCatalog.ts';

export interface ExternalProxyRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  secretEnvVar?: string;
  authMode?: SecretAuthMode;
  customHeaderName?: string;
  queryParamName?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}

export interface ExternalProxyResponse {
  ok: boolean;
  statusCode: number;
  url: string;
  contentType: string;
  headers: Record<string, string>;
  bodyText: string;
  bodyJson?: unknown;
  durationMs: number;
  secretEnvVarUsed: string | null;
  secretRedacted: boolean;
}

const BLOCKED_RESPONSE_HEADERS = new Set(['set-cookie', 'set-cookie2']);

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '').trim();
  const family = net.isIP(clean);
  if (family === 4) {
    const parts = clean.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    const lower = clean.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

export async function validateAndResolveExternalUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('Provide a valid public https:// API URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid API URL format. Include https:// (e.g., https://api.github.com/zen).');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only public https:// API endpoints are permitted for proxied secret requests.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('Private or loopback hostnames are blocked.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private, loopback, or metadata IP addresses are blocked.');
    }
    return parsed;
  }

  const resolved = await dns.lookup(host, { all: true });
  if (!resolved || resolved.length === 0) {
    throw new Error(`Could not resolve DNS for ${host}.`);
  }
  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error(`Blocked non-public resolved address for ${host}.`);
    }
  }

  return parsed;
}

export function getGeminiOrGoogleApiKey(): string | null {
  return process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || null;
}

export function getServerSecretsStatus(): {
  secrets: SecretStatusItem[];
  configuredCount: number;
  customBaseUrlConfigured: boolean;
} {
  const catalogItems: SecretStatusItem[] = KNOWN_SECRET_PROVIDERS.map((provider) => {
    const primarySet = Boolean(process.env[provider.envVar]?.trim());
    const aliasSet = Boolean(
      provider.aliasEnvVars?.some((alias) => Boolean(process.env[alias]?.trim())),
    );
    return {
      ...provider,
      configured: primarySet || aliasSet,
    };
  });

  const knownSet = new Set(KNOWN_SECRET_PROVIDERS.map((p) => p.envVar));
  const extraItems: SecretStatusItem[] = [];
  for (const key of Object.keys(process.env).sort()) {
    if (knownSet.has(key)) continue;
    if (!isAllowedSecretEnvName(key)) continue;
    if (!process.env[key]?.trim()) continue;
    extraItems.push({
      envVar: key,
      label: `Custom Secret (${key})`,
      category: 'custom',
      authMode: 'bearer',
      defaultBaseUrl: process.env.CUSTOM_API_BASE_URL?.trim() || 'https://api.example.com',
      sampleEndpoint: 'https://api.github.com/zen',
      docsHint: 'Detected custom server-side secret from environment / Secrets.',
      configured: true,
      detectedCustom: true,
    });
  }

  const secrets = [...catalogItems, ...extraItems];
  return {
    secrets,
    configuredCount: secrets.filter((s) => s.configured).length,
    customBaseUrlConfigured: Boolean(process.env.CUSTOM_API_BASE_URL?.trim()),
  };
}

function applySecretAuth(
  targetUrl: URL,
  headers: Record<string, string>,
  secretValue: string,
  authMode: SecretAuthMode,
  customHeaderName?: string,
  queryParamName?: string,
) {
  if (authMode === 'none') return;
  if (authMode === 'bearer') {
    headers.Authorization = `Bearer ${secretValue}`;
    return;
  }
  if (authMode === 'x-api-key') {
    headers['X-API-Key'] = secretValue;
    return;
  }
  if (authMode === 'x-goog-api-key') {
    headers['x-goog-api-key'] = secretValue;
    return;
  }
  if (authMode === 'anthropic') {
    headers['x-api-key'] = secretValue;
    if (!headers['anthropic-version']) {
      headers['anthropic-version'] = '2023-06-01';
    }
    return;
  }
  if (authMode === 'query-key') {
    const param = (queryParamName ?? 'key').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 32) || 'key';
    targetUrl.searchParams.set(param, secretValue);
    return;
  }
  if (authMode === 'custom-header') {
    headers[sanitizeProxyHeaderName(customHeaderName)] = secretValue;
  }
}

export async function executeExternalApiProxy(
  req: ExternalProxyRequest,
): Promise<ExternalProxyResponse> {
  const startedAt = Date.now();
  const initialUrl = await validateAndResolveExternalUrl(req.url);

  const rawMethod = (req.method ?? 'GET').toUpperCase();
  const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
  const method = allowedMethods.has(rawMethod) ? rawMethod : 'GET';

  let secretEnvVarUsed: string | null = null;
  let secretValue = '';

  const requestedEnv = req.secretEnvVar?.trim() || '';
  if (requestedEnv) {
    if (!isAllowedSecretEnvName(requestedEnv)) {
      throw new Error(`Secret variable "${requestedEnv}" is not permitted.`);
    }
    if (!isHostAllowedForSecretEnv(requestedEnv, initialUrl.hostname)) {
      throw new Error(
        `Security block: "${requestedEnv}" is pinned to its official provider API host and cannot be sent to "${initialUrl.hostname}".`,
      );
    }
    const found = process.env[requestedEnv]?.trim();
    const aliasFallback =
      requestedEnv === 'GEMINI_API_KEY'
        ? process.env.GOOGLE_API_KEY?.trim()
        : requestedEnv === 'GOOGLE_API_KEY'
          ? process.env.GEMINI_API_KEY?.trim()
          : '';
    const resolvedSecret = found || aliasFallback || '';
    if (!resolvedSecret) {
      throw new Error(
        `API connection "${requestedEnv}" is not configured on the server yet.`,
      );
    }
    secretEnvVarUsed = found ? requestedEnv : requestedEnv === 'GEMINI_API_KEY' ? 'GOOGLE_API_KEY' : 'GEMINI_API_KEY';
    secretValue = resolvedSecret;
  }

  const catalogEntry = KNOWN_SECRET_PROVIDERS.find((p) => p.envVar === requestedEnv);
  const authMode: SecretAuthMode = req.authMode ?? catalogEntry?.authMode ?? 'bearer';

  const requestHeaders: Record<string, string> = {
    Accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
    'User-Agent': 'KovaApiProxy/1.0',
  };

  if (req.headers && typeof req.headers === 'object') {
    for (const [rawKey, rawVal] of Object.entries(req.headers)) {
      if (typeof rawVal !== 'string') continue;
      const safeKey = sanitizeProxyHeaderName(rawKey);
      const lower = safeKey.toLowerCase();
      if (lower === 'authorization' || lower === 'x-api-key' || lower === 'x-goog-api-key') {
        continue;
      }
      requestHeaders[safeKey] = rawVal.slice(0, 1000);
    }
  }

  const hasBody = method !== 'GET' && method !== 'DELETE' && req.body !== undefined;
  let serializedBody: string | undefined;
  if (hasBody) {
    serializedBody = typeof req.body === 'string' ? req.body.slice(0, 200_000) : JSON.stringify(req.body).slice(0, 200_000);
    if (!requestHeaders['Content-Type']) {
      requestHeaders['Content-Type'] = 'application/json';
    }
  }

  let currentUrl = new URL(initialUrl.toString());
  if (secretValue) {
    applySecretAuth(
      currentUrl,
      requestHeaders,
      secretValue,
      authMode,
      req.customHeaderName,
      req.queryParamName,
    );
  }

  const timeoutMs = Math.min(30_000, Math.max(3000, Number(req.timeoutMs) || 15_000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let upstream: Response | null = null;
    for (let hops = 0; hops < 4; hops += 1) {
      upstream = await fetch(currentUrl.toString(), {
        method,
        headers: requestHeaders,
        body: serializedBody,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        if (!location) break;
        const nextUrl = await validateAndResolveExternalUrl(new URL(location, currentUrl).toString());
        if (nextUrl.host !== currentUrl.host) {
          delete requestHeaders.Authorization;
          delete requestHeaders['X-API-Key'];
          delete requestHeaders['x-api-key'];
          delete requestHeaders['x-goog-api-key'];
          if (authMode === 'custom-header') {
            delete requestHeaders[sanitizeProxyHeaderName(req.customHeaderName)];
          }
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
    clearTimeout(timer);

    if (!upstream) {
      throw new Error('External API request did not produce a response.');
    }

    const rawText = (await upstream.text()).slice(0, 250_000);
    const maskedText = secretValue ? maskSecretOccurrences(rawText, secretValue) : rawText;
    const secretRedacted = maskedText !== rawText;

    const responseHeaders: Record<string, string> = {};
    upstream.headers.forEach((value, key) => {
      if (BLOCKED_RESPONSE_HEADERS.has(key.toLowerCase())) return;
      responseHeaders[key] = secretValue ? maskSecretOccurrences(value, secretValue) : value;
    });

    const contentType = upstream.headers.get('content-type') || 'text/plain';
    let bodyJson: unknown;
    if (contentType.includes('application/json') || maskedText.trim().startsWith('{') || maskedText.trim().startsWith('[')) {
      try {
        bodyJson = JSON.parse(maskedText);
      } catch {
        // Return raw text if invalid JSON
      }
    }

    const sanitizedFinalUrl = new URL(currentUrl.toString());
    if (secretValue) {
      for (const [k, v] of sanitizedFinalUrl.searchParams.entries()) {
        if (v === secretValue) sanitizedFinalUrl.searchParams.set(k, '[REDACTED_SECRET]');
      }
    }

    return {
      ok: upstream.ok,
      statusCode: upstream.status,
      url: sanitizedFinalUrl.toString(),
      contentType,
      headers: responseHeaders,
      bodyText: maskedText,
      bodyJson,
      durationMs: Date.now() - startedAt,
      secretEnvVarUsed,
      secretRedacted,
    };
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`External API timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
    }
    throw err;
  }
}

export async function invokeExternalCloudLlm(input: {
  secretEnvVar: string;
  model?: string;
  prompt: string;
  systemPrompt?: string;
}): Promise<{
  providerEnvVar: string;
  modelUsed: string;
  reply: string;
  durationMs: number;
}> {
  const startedAt = Date.now();
  const envVar = input.secretEnvVar.trim();
  if (!isAllowedSecretEnvName(envVar)) {
    throw new Error(`Unsupported LLM secret "${envVar}".`);
  }
  const secret = process.env[envVar]?.trim();
  if (!secret) {
    throw new Error(`API connection "${envVar}" is not configured on the server yet.`);
  }

  const prompt = input.prompt.trim().slice(0, 16_000);
  if (!prompt) {
    throw new Error('Provide a non-empty prompt.');
  }

  const systemPrompt = (input.systemPrompt ?? 'You are Kova, a helpful engineering assistant.')
    .trim()
    .slice(0, 4000);

  if (envVar === 'ANTHROPIC_API_KEY') {
    const model = (input.model ?? 'claude-sonnet-4-20250514').trim();
    const proxyRes = await executeExternalApiProxy({
      url: 'https://api.anthropic.com/v1/messages',
      method: 'POST',
      secretEnvVar: 'ANTHROPIC_API_KEY',
      authMode: 'anthropic',
      body: {
        model,
        max_tokens: 2048,
        system: systemPrompt,
        messages: [{ role: 'user', content: prompt }],
      },
    });
    if (!proxyRes.ok) {
      throw new Error(`Anthropic API (${proxyRes.statusCode}): ${proxyRes.bodyText.slice(0, 300)}`);
    }
    const data = proxyRes.bodyJson as { content?: Array<{ text?: string }> } | undefined;
    const reply = data?.content?.map((c) => c.text ?? '').join('') || proxyRes.bodyText;
    return { providerEnvVar: envVar, modelUsed: model, reply, durationMs: Date.now() - startedAt };
  }

  let endpoint = 'https://api.openai.com/v1/chat/completions';
  let defaultModel = 'gpt-4o-mini';
  if (envVar === 'OPENROUTER_API_KEY') {
    endpoint = 'https://openrouter.ai/api/v1/chat/completions';
    defaultModel = 'nvidia/nemotron-3-super-120b-a12b:free';
  } else if (envVar === 'GROQ_API_KEY') {
    endpoint = 'https://api.groq.com/openai/v1/chat/completions';
    defaultModel = 'llama-3.3-70b-versatile';
  } else if (envVar === 'HF_TOKEN') {
    endpoint = 'https://router.huggingface.co/v1/chat/completions';
    defaultModel = 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16';
  } else if (envVar === 'NVIDIA_API_KEY') {
    endpoint = 'https://integrate.api.nvidia.com/v1/chat/completions';
    defaultModel = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
  } else if (envVar === 'CUSTOM_API_KEY') {
    const rawBase = process.env.CUSTOM_API_BASE_URL?.trim();
    if (!rawBase) {
      throw new Error('CUSTOM_API_BASE_URL must be configured on the server to use CUSTOM_API_KEY for LLM calls.');
    }
    const cleanBase = rawBase.replace(/\/+$/, '');
    endpoint = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
    defaultModel = 'default';
  }

  const model = (input.model?.trim() || defaultModel).slice(0, 120);
  const proxyRes = await executeExternalApiProxy({
    url: endpoint,
    method: 'POST',
    secretEnvVar: envVar,
    authMode: 'bearer',
    body: {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
    },
  });
  if (!proxyRes.ok) {
    throw new Error(`${envVar} API (${proxyRes.statusCode}): ${proxyRes.bodyText.slice(0, 300)}`);
  }
  const data = proxyRes.bodyJson as {
    choices?: Array<{ message?: { content?: string } }>;
  } | undefined;
  const reply = data?.choices?.[0]?.message?.content?.trim() || proxyRes.bodyText;
  return { providerEnvVar: envVar, modelUsed: model, reply, durationMs: Date.now() - startedAt };
}
