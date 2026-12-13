import dns from 'node:dns/promises';
import net from 'node:net';
import {
  discoverContactSubpageUrls,
  extractBusinessEmailsFromHtml,
  validatePublicWebsiteUrl,
} from '../src/lib/salesEngine.ts';
import type { DiscoveredBusinessEmail } from '../src/lib/types.ts';
import { isPrivateOrReservedIp } from './secretsProxy.ts';

export interface WebsiteEmailCrawlResult {
  websiteUrl: string;
  domain: string;
  emails: DiscoveredBusinessEmail[];
  contactPageUrl?: string;
  crawledPages: string[];
  siteSnippet: string;
}

async function assertPublicDnsHost(rawUrl: string): Promise<{ url: string; domain: string }> {
  const checked = validatePublicWebsiteUrl(rawUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const parsed = new URL(checked.url);
  const host = parsed.hostname.toLowerCase();

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or reserved IP addresses are blocked.');
    }
    return { url: checked.url, domain: checked.domain };
  }

  const records = await Promise.race([
    dns.lookup(host, { all: true }).catch(() => []),
    new Promise<Array<{ address: string }>>((resolve) => setTimeout(() => resolve([]), 2500)),
  ]);
  if (records.length === 0) {
    throw new Error(`Could not resolve public domain "${host}".`);
  }
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error(`Domain "${host}" resolved to a blocked private address.`);
    }
  }
  return { url: checked.url, domain: checked.domain };
}

async function fetchPublicHtmlSafely(rawUrl: string, timeoutMs = 7000): Promise<{ finalUrl: string; html: string } | null> {
  let currentUrl = (await assertPublicDnsHost(rawUrl)).url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'KovaSalesCrawler/1.0 (+https://www.agentkova.com)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = (await assertPublicDnsHost(nextUrl)).url;
        continue;
      }
      break;
    }
    clearTimeout(timer);

    if (!res || !res.ok) return null;

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml') && !contentType.includes('text/plain')) {
      return null;
    }

    const html = (await res.text()).slice(0, 500_000);
    return { finalUrl: currentUrl, html };
  } catch {
    clearTimeout(timer);
    return null;
  }
}

function extractReadableSnippet(html: string): string {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);

  const bodyText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return [
    titleMatch ? `Title: ${titleMatch[1].replace(/<[^>]+>/g, '').trim()}` : '',
    metaDescMatch ? `Description: ${metaDescMatch[1].trim()}` : '',
    bodyText.slice(0, 3500),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Crawls a public company website homepage + up to 3 same-origin contact/about/sales pages
 * to extract verified public business emails with strict DNS-validated SSRF protection.
 */
export async function crawlCompanyBusinessEmails(
  rawWebsiteUrl: string,
  options?: {
    homeTimeoutMs?: number;
    subpageTimeoutMs?: number;
    maxSubpages?: number;
    stopOnFirstEmail?: boolean;
  },
): Promise<WebsiteEmailCrawlResult> {
  const safe = await assertPublicDnsHost(rawWebsiteUrl);
  const crawledPages: string[] = [];
  const mergedMap = new Map<string, DiscoveredBusinessEmail>();
  let contactPageUrl: string | undefined;
  let siteSnippet = '';
  const homeTimeoutMs = options?.homeTimeoutMs ?? 7500;
  const subpageTimeoutMs = options?.subpageTimeoutMs ?? 6000;
  const maxSubpages = options?.maxSubpages ?? 3;
  const stopOnFirstEmail = options?.stopOnFirstEmail === true;

  const mergeList = (list: DiscoveredBusinessEmail[]) => {
    for (const item of list) {
      const prev = mergedMap.get(item.email);
      if (!prev || (prev.confidence !== 'high' && item.confidence === 'high')) {
        mergedMap.set(item.email, item);
      }
    }
  };

  const home = await fetchPublicHtmlSafely(safe.url, homeTimeoutMs);
  if (home) {
    crawledPages.push(home.finalUrl);
    siteSnippet = extractReadableSnippet(home.html);
    mergeList(extractBusinessEmailsFromHtml(home.html, home.finalUrl, safe.domain));

    const subpages = discoverContactSubpageUrls(home.html, home.finalUrl).slice(0, maxSubpages);
    contactPageUrl = subpages.find((u) => /contact/i.test(u)) || subpages[0];

    if (!stopOnFirstEmail || mergedMap.size === 0) {
      const subResults = await Promise.all(
        subpages.map((pageUrl) => fetchPublicHtmlSafely(pageUrl, subpageTimeoutMs)),
      );
      for (const page of subResults) {
        if (!page) continue;
        crawledPages.push(page.finalUrl);
        if (!contactPageUrl && /contact/i.test(page.finalUrl)) {
          contactPageUrl = page.finalUrl;
        }
        mergeList(extractBusinessEmailsFromHtml(page.html, page.finalUrl, safe.domain));
      }
    }
  }

  return {
    websiteUrl: safe.url,
    domain: safe.domain,
    emails: Array.from(mergedMap.values()).slice(0, 12),
    contactPageUrl,
    crawledPages: Array.from(new Set(crawledPages)),
    siteSnippet,
  };
}
