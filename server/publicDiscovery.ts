import { FREE_AUTO_ROUTES, FREE_ROUTER_CANDIDATE_POOL } from '../src/lib/freeModelRouter.ts';

/**
 * Generates machine-readable AI discovery endpoints (FreeAI-style):
 * - /llms.txt
 * - /llms-full.txt
 * - /openapi.json (OpenAPI 3.1.0 for /api/v1)
 */
export function renderLlmsTxt(origin: string): string {
  const base = origin.replace(/\/+$/, '');
  return `# Agent Kova

> Kova provides free-tier multi-model routing through an OpenAI-compatible Chat Completions API with automatic cross-provider failover.

Base URL: ${base}/api/v1
Default model: auto/coding:free
Header: \`Authorization: Bearer <Kova API token>\`
Create a scoped token in Soul & Identity → Auto-Router & OpenAI-Compatible API. Never paste API tokens into prompts.

- GET ${base}/api/v1/models lists auto-routing aliases and configured open-weight models in \`data[].id\`.
- POST ${base}/api/v1/chat/completions accepts JSON with \`model\` and \`messages\`. Set \`stream: true\` for SSE streaming.
- Responses include \`X-Kova-Route-Alias\`, \`X-Kova-Model-Used\`, \`X-Kova-Provider\`, and \`X-Kova-Fallback-Attempts\` headers so clients can always attribute which model answered.
- On HTTP 429, wait \`Retry-After\` seconds.

## Discovery & Documentation
- [Overview](${base}/overview)
- [Documentation](${base}/docs)
- [llms-full.txt](${base}/llms-full.txt)
- [OpenAPI 3.1 Spec](${base}/openapi.json)
- [Privacy](${base}/privacy)
`;
}

export function renderLlmsFullTxt(origin: string): string {
  const base = origin.replace(/\/+$/, '');
  const aliasLines = FREE_AUTO_ROUTES.map(
    (r) => `- \`${r.id}\`: ${r.description}`,
  ).join('\n');

  return `${renderLlmsTxt(base)}
## Auto-Routing Aliases
${aliasLines}

## OpenAI SDK Quickstart (TypeScript)
\`\`\`ts
import OpenAI from "openai";

const kova = new OpenAI({
  baseURL: "${base}/api/v1",
  apiKey: process.env.KOVA_API_KEY,
});

const reply = await kova.chat.completions.create({
  model: "auto/coding:free",
  messages: [{ role: "user", content: "Write a debounce helper in TypeScript" }],
});

console.log(reply.choices[0].message.content);
\`\`\`

## Python Quickstart
\`\`\`python
from openai import OpenAI
import os

client = OpenAI(
    base_url="${base}/api/v1",
    api_key=os.environ["KOVA_API_KEY"],
)

resp = client.chat.completions.create(
    model="auto/coding:free",
    messages=[{"role": "user", "content": "Explain binary search briefly"}],
)
print(resp.choices[0].message.content)
\`\`\`

## Candidate Model Families
${FREE_ROUTER_CANDIDATE_POOL.map((c) => `- \`${c.model}\` (${c.provider}, ctx ${c.contextLength})`).join('\n')}
`;
}

export function buildOpenApiSpec(origin: string) {
  const base = origin.replace(/\/+$/, '');
  return {
    openapi: '3.1.0',
    info: {
      title: 'Agent Kova OpenAI-Compatible API',
      version: '1.0.0',
      description:
        'List auto-routing free aliases and configured open-weight models, and execute OpenAI-compatible chat completions with automatic cross-provider failover.',
    },
    servers: [{ url: `${base}/api/v1` }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            'Use a Firebase ID token or a scoped Kova Editor API token generated in Soul & Identity.',
        },
      },
      schemas: {
        ModelObject: {
          type: 'object',
          required: ['id', 'object', 'created', 'owned_by', 'free'],
          properties: {
            id: { type: 'string', example: 'auto/coding:free' },
            object: { type: 'string', const: 'model' },
            created: { type: 'integer' },
            owned_by: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            context_length: { type: 'integer' },
            free: { type: 'boolean' },
          },
        },
        ChatCompletionRequest: {
          type: 'object',
          required: ['model', 'messages'],
          properties: {
            model: { type: 'string', default: 'auto/coding:free' },
            messages: {
              type: 'array',
              items: {
                type: 'object',
                required: ['role', 'content'],
                properties: {
                  role: { type: 'string', enum: ['system', 'user', 'assistant', 'tool'] },
                  content: { type: 'string' },
                },
              },
            },
            temperature: { type: 'number', minimum: 0, maximum: 1.5 },
            max_tokens: { type: 'integer', minimum: 64, maximum: 8192 },
            stream: { type: 'boolean', default: false },
          },
        },
      },
    },
    paths: {
      '/models': {
        get: {
          summary: 'List available auto-routing aliases and models',
          responses: {
            '200': {
              description: 'OpenAI-compatible model list',
            },
          },
        },
      },
      '/chat/completions': {
        post: {
          summary: 'Create a chat completion (supports auto/*:free failover and SSE streaming)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ChatCompletionRequest' },
              },
            },
          },
          responses: {
            '200': { description: 'Chat completion JSON or SSE stream' },
            '400': { description: 'Invalid request payload' },
            '401': { description: 'Missing or invalid bearer token' },
            '429': { description: 'Rate limit reached (honor Retry-After)' },
          },
        },
      },
    },
  };
}
