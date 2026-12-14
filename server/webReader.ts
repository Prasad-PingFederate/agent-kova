import dns from 'node:dns/promises';
import net from 'node:net';
import { validatePublicWebsiteUrl } from '../src/lib/salesEngine.ts';
import { isPrivateOrReservedIp } from './secretsProxy.ts';

export interface WebExtractedLink {
  text: string;
  href: string;
}

export interface WebExtractResult {
  url: string;
  finalUrl: string;
  statusCode: number;
  title: string;
  description: string;
  headings: string[];
  links: WebExtractedLink[];
  textContent: string;
  wordCount: number;
  fetchedAt: string;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractStructuredWebpage(html: string, baseUrl: string): Omit<
  WebExtractResult,
  'finalUrl' | 'statusCode' | 'fetchedAt'
> {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]).slice(0, 200) : baseUrl;

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const description = metaDescMatch ? decodeHtmlEntities(metaDescMatch[1]).trim().slice(0, 400) : '';

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRegex.exec(html)) !== null && headings.length < 25) {
    const clean = stripTags(hm[1]);
    if (clean && !headings.includes(clean)) {
      headings.push(clean.slice(0, 180));
    }
  }

  const links: WebExtractedLink[] = [];
  const seenHref = new Set<string>();
  const linkRegex = /<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRegex.exec(html)) !== null && links.length < 40) {
    const rawHref = lm[1].trim();
    const label = stripTags(lm[2]).slice(0, 120);
    if (!label || /^(javascript|mailto|tel):/i.test(rawHref)) continue;
    try {
      const resolved = new URL(rawHref, baseUrl).toString();
      if (!/^https?:\/\//i.test(resolved) || seenHref.has(resolved)) continue;
      seenHref.add(resolved);
      links.push({ text: label, href: resolved });
    } catch {
      // Ignore malformed relative hrefs
    }
  }

  const cleanedBody = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const textContent = decodeHtmlEntities(cleanedBody)
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .slice(0, 14000);

  const wordCount = textContent ? textContent.split(/\s+/).filter(Boolean).length : 0;

  return {
    url: baseUrl,
    title,
    description,
    headings,
    links,
    textContent,
    wordCount,
  };
}

export async function assertDnsPublicWebsiteUrl(rawUrl: string): Promise<string> {
  const checked = validatePublicWebsiteUrl(rawUrl);
  if (!checked.ok) {
    throw new Error(checked.error || 'Enter a valid public https:// URL.');
  }
  const parsed = new URL(checked.url);
  const host = parsed.hostname.toLowerCase();
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private, loopback, or metadata IP addresses are blocked.');
    }
    return checked.url;
  }
  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (records.length === 0) {
    throw new Error(`Could not resolve DNS for "${host}".`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Blocked non-public resolved IP address for "${host}".`);
    }
  }
  return checked.url;
}

export async function extractPublicWebpage(rawUrl: string): Promise<WebExtractResult> {
  let currentUrl = await assertDnsPublicWebsiteUrl(rawUrl);
  const initialSafeUrl = currentUrl;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'KovaWebReader/1.0 (+https://www.agentkova.com)',
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const resolvedNext = new URL(location, currentUrl).toString();
        currentUrl = await assertDnsPublicWebsiteUrl(resolvedNext);
        continue;
      }
      break;
    }
    clearTimeout(timer);

    if (!res) {
      throw new Error('Website did not return a response.');
    }

    const contentType = res.headers.get('content-type') || '';
    const rawText = (await res.text()).slice(0, 1_500_000);

    if (!res.ok) {
      throw new Error(`Website returned HTTP ${res.status} (${res.statusText || 'error'}).`);
    }

    if (contentType.includes('application/json') || contentType.includes('text/plain')) {
      const clipped = rawText.slice(0, 14000);
      return {
        url: initialSafeUrl,
        finalUrl: currentUrl,
        statusCode: res.status,
        title: currentUrl,
        description: contentType,
        headings: [],
        links: [],
        textContent: clipped,
        wordCount: clipped.split(/\s+/).filter(Boolean).length,
        fetchedAt: new Date().toISOString(),
      };
    }

    const extracted = extractStructuredWebpage(rawText, currentUrl);
    return {
      ...extracted,
      url: initialSafeUrl,
      finalUrl: currentUrl,
      statusCode: res.status,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Website request timed out after 12 seconds.');
    }
    throw err;
  }
}
