export type SecretAuthMode =
  | 'bearer'
  | 'x-api-key'
  | 'x-goog-api-key'
  | 'anthropic'
  | 'query-key'
  | 'custom-header'
  | 'none';

export type SecretCategory = 'google' | 'llm' | 'developer' | 'saas' | 'custom';

export interface SecretProviderDescriptor {
  envVar: string;
  aliasEnvVars?: string[];
  label: string;
  category: SecretCategory;
  authMode: SecretAuthMode;
  defaultBaseUrl: string;
  sampleEndpoint: string;
  docsHint: string;
}

export interface SecretStatusItem extends SecretProviderDescriptor {
  configured: boolean;
  detectedCustom?: boolean;
}

export const KNOWN_SECRET_PROVIDERS: SecretProviderDescriptor[] = [
  {
    envVar: 'GEMINI_API_KEY',
    aliasEnvVars: ['GOOGLE_API_KEY'],
    label: 'Google Gemini / Google API',
    category: 'google',
    authMode: 'x-goog-api-key',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    sampleEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    docsHint: 'Powers Kova Agent, Code Studio, Creative Studio, Decision Model, and Google REST APIs.',
  },
  {
    envVar: 'GOOGLE_API_KEY',
    label: 'Google Cloud / Maps / YouTube API',
    category: 'google',
    authMode: 'query-key',
    defaultBaseUrl: 'https://www.googleapis.com',
    sampleEndpoint: 'https://www.googleapis.com/books/v1/volumes?q=autonomous+agents',
    docsHint: 'Used via ?key= or x-goog-api-key for Google REST APIs (also works as Gemini fallback).',
  },
  {
    envVar: 'OPENAI_API_KEY',
    label: 'OpenAI API',
    category: 'llm',
    authMode: 'bearer',
    defaultBaseUrl: 'https://api.openai.com/v1',
    sampleEndpoint: 'https://api.openai.com/v1/models',
    docsHint: 'Call OpenAI Responses, Chat Completions, Embeddings, or Images via server proxy.',
  },
  {
    envVar: 'ANTHROPIC_API_KEY',
    label: 'Anthropic Claude API',
    category: 'llm',
    authMode: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    sampleEndpoint: 'https://api.anthropic.com/v1/models',
    docsHint: 'Automatically injects x-api-key and anthropic-version: 2023-06-01 server-side.',
  },
  {
    envVar: 'OPENROUTER_API_KEY',
    label: 'OpenRouter API',
    category: 'llm',
    authMode: 'bearer',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    sampleEndpoint: 'https://openrouter.ai/api/v1/models',
    docsHint: 'Route prompts across 200+ cloud models with a single server secret.',
  },
  {
    envVar: 'GROQ_API_KEY',
    label: 'Groq Cloud API',
    category: 'llm',
    authMode: 'bearer',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    sampleEndpoint: 'https://api.groq.com/openai/v1/models',
    docsHint: 'Ultra-low-latency Llama, DeepSeek, and Qwen inference on Groq.',
  },
  {
    envVar: 'AWS_BEARER_TOKEN_BEDROCK',
    label: 'Amazon Bedrock / Ergo API',
    category: 'llm',
    authMode: 'bearer',
    defaultBaseUrl: 'https://bedrock-runtime.us-west-2.amazonaws.com',
    sampleEndpoint: 'https://bedrock-runtime.us-west-2.amazonaws.com/model/global.amazon.ergo-1.0/converse',
    docsHint: 'Used by Amazon Bedrock & Amazon Ergo 1.0 API endpoints.',
  },
  {
    envVar: 'NVIDIA_API_KEY',
    label: 'NVIDIA NIM Free API (Nemotron)',
    category: 'llm',
    authMode: 'bearer',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    sampleEndpoint: 'https://integrate.api.nvidia.com/v1/models',
    docsHint: 'Official NVIDIA NIM serverless free credits for Nemotron 3.5 / v3, DeepSeek, Llama & Qwen.',
  },
  {
    envVar: 'HF_TOKEN',
    label: 'Hugging Face Inference & Hub API',
    category: 'llm',
    authMode: 'bearer',
    defaultBaseUrl: 'https://router.huggingface.co/v1',
    sampleEndpoint: 'https://router.huggingface.co/v1/models',
    docsHint: 'Run NVIDIA Nemotron 3.5 / v3 and open-weights models via router.huggingface.co & HF Hub.',
  },
  {
    envVar: 'GITHUB_TOKEN',
    label: 'GitHub REST / GraphQL API',
    category: 'developer',
    authMode: 'bearer',
    defaultBaseUrl: 'https://api.github.com',
    sampleEndpoint: 'https://api.github.com/user/repos?per_page=5',
    docsHint: 'Read/create issues, pull requests, and workflows via api.github.com.',
  },
  {
    envVar: 'SLACK_BOT_TOKEN',
    label: 'Slack Web API',
    category: 'saas',
    authMode: 'bearer',
    defaultBaseUrl: 'https://slack.com/api',
    sampleEndpoint: 'https://slack.com/api/auth.test',
    docsHint: 'Post channel updates or read Slack conversations through server proxy.',
  },
  {
    envVar: 'NOTION_API_KEY',
    label: 'Notion API',
    category: 'saas',
    authMode: 'bearer',
    defaultBaseUrl: 'https://api.notion.com/v1',
    sampleEndpoint: 'https://api.notion.com/v1/users/me',
    docsHint: 'Query databases and sync pages with Notion.',
  },
  {
    envVar: 'STRIPE_SECRET_KEY',
    label: 'Stripe API',
    category: 'saas',
    authMode: 'bearer',
    defaultBaseUrl: 'https://api.stripe.com/v1',
    sampleEndpoint: 'https://api.stripe.com/v1/balance',
    docsHint: 'Read balances, customers, and invoices cleanly on the backend.',
  },
  {
    envVar: 'SERPER_API_KEY',
    label: 'Serper Web Search API',
    category: 'saas',
    authMode: 'x-api-key',
    defaultBaseUrl: 'https://google.serper.dev',
    sampleEndpoint: 'https://google.serper.dev/search',
    docsHint: 'Google SERP JSON search API via X-API-KEY.',
  },
  {
    envVar: 'CUSTOM_API_KEY',
    label: 'Any Custom HTTPS API',
    category: 'custom',
    authMode: 'bearer',
    defaultBaseUrl: 'https://api.example.com/v1',
    sampleEndpoint: 'https://api.github.com/zen',
    docsHint: 'Pairs with CUSTOM_API_BASE_URL or any custom KOVA_SECRET_* server variable.',
  },
];

const RESERVED_SYSTEM_ENV_NAMES = new Set([
  'PATH',
  'HOME',
  'USER',
  'PORT',
  'HOST',
  'HOSTNAME',
  'PWD',
  'SHELL',
  'TERM',
  'LANG',
  'NODE_ENV',
  'DISABLE_HMR',
  'APP_URL',
  'KOVA_WORKSPACE_ROOT',
  'DATABASE_URL',
  'CLOUD_SQL_CONNECTION_NAME',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'FIREBASE_CONFIG',
  'SESSION_SECRET',
  'JWT_SECRET',
  // Internal platform mail, telecom, cron, auth & vault secrets MUST NEVER be proxied to arbitrary URLs
  'BREVO_API_KEY',
  'RESEND_API_KEY',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'IMAP_HOST',
  'IMAP_PORT',
  'IMAP_USER',
  'IMAP_PASS',
  'TELNYX_API_KEY',
  'TELNYX_CONNECTION_ID',
  'TELNYX_FROM_NUMBER',
  'PLIVO_AUTH_ID',
  'PLIVO_AUTH_TOKEN',
  'PLIVO_FROM_NUMBER',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_FROM_NUMBER',
  'CRON_SECRET',
  'VAULT_MASTER_KEY',
  'SALES_ROOM_SIGNING_SECRET',
  'ADMIN_PASSCODE',
  'VERCEL_OIDC_TOKEN',
  'VERCEL_TOKEN',
  'VERCEL_ARTIFACTS_TOKEN',
]);

const KNOWN_ENV_SET = new Set(KNOWN_SECRET_PROVIDERS.map((p) => p.envVar));

/**
 * Pins each known provider secret to its official API hostname(s) so a secret can NEVER
 * be exfiltrated by directing /api/integrations/proxy to an attacker-controlled domain.
 */
const SECRET_ALLOWED_HOSTS: Record<string, string[]> = {
  GEMINI_API_KEY: ['generativelanguage.googleapis.com', 'googleapis.com'],
  GOOGLE_API_KEY: ['googleapis.com', 'generativelanguage.googleapis.com'],
  OPENAI_API_KEY: ['api.openai.com'],
  ANTHROPIC_API_KEY: ['api.anthropic.com'],
  OPENROUTER_API_KEY: ['openrouter.ai'],
  GROQ_API_KEY: ['api.groq.com'],
  NVIDIA_API_KEY: ['integrate.api.nvidia.com', 'api.nvcf.nvidia.com'],
  AWS_BEARER_TOKEN_BEDROCK: ['amazonaws.com'],
  HF_TOKEN: ['router.huggingface.co', 'huggingface.co', 'api-inference.huggingface.co'],
  GITHUB_TOKEN: ['api.github.com', 'uploads.github.com'],
  SLACK_BOT_TOKEN: ['slack.com'],
  NOTION_API_KEY: ['api.notion.com'],
  STRIPE_SECRET_KEY: ['api.stripe.com'],
  SERPER_API_KEY: ['google.serper.dev'],
};

export function isHostAllowedForSecretEnv(secretEnvVar: string, targetHost: string): boolean {
  const key = secretEnvVar.trim();
  const host = targetHost.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  const allowed = SECRET_ALLOWED_HOSTS[key];
  if (!allowed) return true; // Custom KOVA_SECRET_* / CUSTOM_API_KEY allowed only for verified owner
  return allowed.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/**
 * Validates whether an environment variable name is safe to reference as an external API secret.
 * Blocks reserved system, mail, telecom, and vault variables.
 */
export function isAllowedSecretEnvName(rawName: string): boolean {
  const name = rawName.trim();
  if (!name || !/^[A-Z][A-Z0-9_]{2,63}$/.test(name)) return false;
  if (RESERVED_SYSTEM_ENV_NAMES.has(name)) return false;
  if (
    name.startsWith('VITE_') ||
    name.startsWith('NEXT_PUBLIC_') ||
    name.startsWith('VERCEL_') ||
    name.startsWith('SMTP_') ||
    name.startsWith('IMAP_') ||
    name.startsWith('TWILIO_') ||
    name.startsWith('TELNYX_') ||
    name.startsWith('PLIVO_')
  ) {
    return false;
  }
  if (KNOWN_ENV_SET.has(name)) return true;
  if (name.startsWith('KOVA_SECRET_')) return true;
  if (name.endsWith('_API_KEY') || name.endsWith('_ACCESS_TOKEN') || name.endsWith('_BOT_TOKEN')) {
    return true;
  }
  return false;
}

export function sanitizeProxyHeaderName(rawName?: string): string {
  const name = (rawName ?? '').trim();
  if (!name || !/^[A-Za-z][A-Za-z0-9-]{1,48}$/.test(name)) return 'X-API-Key';
  const lower = name.toLowerCase();
  if (lower === 'host' || lower === 'content-length' || lower === 'cookie' || lower === 'connection') {
    return 'X-API-Key';
  }
  return name;
}

export function maskSecretOccurrences(text: string, secretValue: string): string {
  if (!text || !secretValue || secretValue.length < 6) return text;
  const escaped = secretValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(escaped, 'g'), '[REDACTED_SECRET]');
}
