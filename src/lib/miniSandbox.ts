export type MiniCategory = 'productivity' | 'calculator' | 'learning' | 'developer' | 'custom';

export const VALID_MINI_CATEGORIES: readonly MiniCategory[] = [
  'productivity',
  'calculator',
  'learning',
  'developer',
  'custom',
] as const;

export const MAX_MINI_HTML_BYTES = 120_000;

export const MINI_SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";

/**
 * Strips potentially unsafe head directives (<base>, meta refresh, or competing CSP tags)
 * and injects a strict Content-Security-Policy meta tag so AI-generated Mini-Apps run
 * completely isolated inside a sandboxed opaque-origin iframe.
 */
export function buildSandboxedMiniHtml(rawHtml: string, title = 'Kova Mini'): string {
  const safeTitle = title.replace(/[<>&"']/g, '').slice(0, 100) || 'Kova Mini';
  let cleaned = (rawHtml || '').trim().slice(0, MAX_MINI_HTML_BYTES);

  // Strip fenced markdown blocks if model ever wraps output
  const fenceMatch = cleaned.match(/^```(?:html)?\s*\n([\s\S]*?)\n```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  // Remove any <base ...> tags, meta http-equiv refresh, or competing CSP meta tags
  cleaned = cleaned
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:refresh|content-security-policy)["']?[^>]*>/gi, '');

  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${MINI_SANDBOX_CSP}" />`;
  const viewportMeta = '<meta name="viewport" content="width=device-width, initial-scale=1.0" />';

  if (/<head\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head\b[^>]*>/i, (match) => `${match}\n${cspMeta}\n${viewportMeta}`);
  }

  if (/<html\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(
      /<html\b[^>]*>/i,
      (match) => `${match}\n<head>\n<meta charset="UTF-8" />\n${cspMeta}\n${viewportMeta}\n<title>${safeTitle}</title>\n</head>`,
    );
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  ${cspMeta}
  ${viewportMeta}
  <title>${safeTitle}</title>
</head>
<body>
${cleaned}
</body>
</html>`;
}

export function validateMiniInput(input: {
  name: string;
  description: string;
  category: MiniCategory;
  html: string;
}): {
  ok: boolean;
  error?: string;
  data?: { name: string; description: string; category: MiniCategory; html: string };
} {
  const name = (input.name ?? '').trim();
  const description = (input.description ?? '').trim();
  const html = (input.html ?? '').trim();

  if (!name) return { ok: false, error: 'Mini name is required.' };
  if (name.length > 100) return { ok: false, error: 'Mini name must be 100 characters or fewer.' };
  if (!html) return { ok: false, error: 'Mini HTML content cannot be empty.' };
  if (html.length > MAX_MINI_HTML_BYTES) {
    return { ok: false, error: 'Mini HTML exceeds the 120 KB limit.' };
  }

  const category: MiniCategory = VALID_MINI_CATEGORIES.includes(input.category)
    ? input.category
    : 'custom';

  return {
    ok: true,
    data: {
      name,
      description: description.slice(0, 260) || 'Interactive Kova Mini app',
      category,
      html,
    },
  };
}

/**
 * Computes the next scheduled run timestamp for a recurring Kova Scheduled Task.
 */
export function computeNextRunIso(
  cadence: 'hourly' | 'daily' | 'weekly' | 'manual',
  fromMs = Date.now(),
): string | null {
  switch (cadence) {
    case 'hourly':
      return new Date(fromMs + 60 * 60 * 1000).toISOString();
    case 'daily':
      return new Date(fromMs + 24 * 60 * 60 * 1000).toISOString();
    case 'weekly':
      return new Date(fromMs + 7 * 24 * 60 * 60 * 1000).toISOString();
    case 'manual':
      return null;
  }
}

export function formatCountdownLabel(nextRunIso?: string | null, nowMs = Date.now()): string {
  if (!nextRunIso) return 'On demand';
  const target = new Date(nextRunIso).getTime();
  if (Number.isNaN(target)) return 'On demand';
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (diffSec <= 0) return 'Due now';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `In ${days}d ${hours}h`;
  if (hours > 0) return `In ${hours}h ${mins}m`;
  if (mins > 0) return `In ${mins}m`;
  return `In ${diffSec}s`;
}
