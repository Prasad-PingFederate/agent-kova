import dns from 'node:dns/promises';
import net from 'node:net';
import {
  discoverContactSubpageUrls,
  extractBusinessEmailsFromHtml,
  validatePublicWebsiteUrl,
} from '../src/lib/salesEngine.ts';
import type { DiscoveredBusinessEmail } from '../src/lib/types.ts';
import { isDeliverableSellerEmail } from '../src/lib/salesAutopilotEngine.ts';
import { isPrivateOrReservedIp } from './secretsProxy.ts';

export interface WebsiteEmailCrawlResult {
  websiteUrl: string;
  domain: string;
  emails: DiscoveredBusinessEmail[];
  contactPageUrl?: string;
  crawledPages: string[];
  siteSnippet: string;
}

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Standard Shopify / WooCommerce / Indian D2C contact & statutory policy endpoints
// where brands publish verified public business emails even when /contact is a JS form.
const D2C_CONTACT_AND_POLICY_PATHS = [
  '/pages/contact-us',
  '/pages/contact',
  '/contact-us',
  '/policies/contact-information',
  '/policies/terms-of-service',
  '/policies/privacy-policy',
  '/policies/refund-policy',
];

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

/**
 * Reads response body under the active AbortController timeout, preserving both the head
 * (metadata/navigation links) and tail (footer contact emails) of large D2C pages.
 */
async function readBoundedHtml(
  res: Response,
  controller: AbortController,
  maxStreamBytes = 2_500_000,
): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    return text.length > 700_000
      ? `${text.slice(0, 350_000)}\n${text.slice(-350_000)}`
      : text;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let collected = '';

  const abortPromise = new Promise<{ done: true; value: undefined }>((resolve) => {
    if (controller.signal.aborted) {
      resolve({ done: true, value: undefined });
      return;
    }
    controller.signal.addEventListener('abort', () => resolve({ done: true, value: undefined }), {
      once: true,
    });
  });

  try {
    while (!controller.signal.aborted) {
      const next = await Promise.race([reader.read(), abortPromise]);
      if (next.done) break;
      if (next.value) {
        totalBytes += next.value.byteLength;
        collected += decoder.decode(next.value, { stream: true });
        if (totalBytes >= maxStreamBytes) {
          controller.abort();
          break;
        }
      }
    }
    collected += decoder.decode();
  } catch {
    // Return any partial HTML already received before abort/stream end
  } finally {
    // Never await reader.cancel() on slow keep-alive connections; abort tears down the socket immediately.
    void reader.cancel().catch(() => {});
  }
  if (collected.length > 700_000) {
    return `${collected.slice(0, 350_000)}\n${collected.slice(-350_000)}`;
  }
  return collected;
}

async function fetchPublicHtmlSafely(
  rawUrl: string,
  timeoutMs = 6000,
  skipDnsCheck = false,
): Promise<{ finalUrl: string; html: string } | null> {
  let currentUrl = skipDnsCheck ? rawUrl : (await assertPublicDnsHost(rawUrl)).url;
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
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-IN,en;q=0.9',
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

    if (!res || !res.ok) return null;

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml') &&
      !contentType.includes('text/plain')
    ) {
      return null;
    }

    // Keep AbortController timer active while streaming body so slow 4MB storefronts never hang!
    const html = await readBoundedHtml(res, controller);
    return html ? { finalUrl: currentUrl, html } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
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
 * Crawls a public company website homepage + discovered partnership/contact subpages +
 * automatic D2C/Shopify policy fallback pages to extract verified public business emails
 * with strict DNS-validated SSRF protection.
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
  const visitedNormalized = new Set<string>();
  const mergedMap = new Map<string, DiscoveredBusinessEmail>();
  let contactPageUrl: string | undefined;
  let siteSnippet = '';
  const homeTimeoutMs = options?.homeTimeoutMs ?? 5500;
  const subpageTimeoutMs = options?.subpageTimeoutMs ?? 4000;
  const maxSubpages = options?.maxSubpages ?? 3;
  const stopOnFirstEmail = options?.stopOnFirstEmail === true;

  const normalizeKey = (u: string) => u.replace(/\/+$/, '').toLowerCase();

  const mergeList = (list: DiscoveredBusinessEmail[]) => {
    for (const item of list) {
      const prev = mergedMap.get(item.email);
      if (!prev || (prev.confidence !== 'high' && item.confidence === 'high')) {
        mergedMap.set(item.email, item);
      }
    }
  };

  const hasDeliverableEmail = () =>
    Array.from(mergedMap.values()).some((e) => isDeliverableSellerEmail(e.email));

  // Phase A: Fetch homepage & discovered contact/partnership links
  const home = await fetchPublicHtmlSafely(safe.url, homeTimeoutMs, true);
  let canonicalOrigin = new URL(safe.url).origin;

  if (home) {
    canonicalOrigin = new URL(home.finalUrl).origin;
    crawledPages.push(home.finalUrl);
    visitedNormalized.add(normalizeKey(home.finalUrl));
    siteSnippet = extractReadableSnippet(home.html);
    mergeList(extractBusinessEmailsFromHtml(home.html, home.finalUrl, safe.domain));

    const subpages = discoverContactSubpageUrls(home.html, home.finalUrl).slice(0, maxSubpages);
    contactPageUrl = subpages.find((u) => /contact/i.test(u)) || subpages[0];

    if (!stopOnFirstEmail || !hasDeliverableEmail()) {
      const toFetch = subpages.filter((u) => !visitedNormalized.has(normalizeKey(u)));
      toFetch.forEach((u) => visitedNormalized.add(normalizeKey(u)));
      const subResults = await Promise.all(
        toFetch.map((pageUrl) => fetchPublicHtmlSafely(pageUrl, subpageTimeoutMs, true)),
      );
      for (const page of subResults) {
        if (!page) continue;
        crawledPages.push(page.finalUrl);
        visitedNormalized.add(normalizeKey(page.finalUrl));
        if (!contactPageUrl && /contact/i.test(page.finalUrl)) {
          contactPageUrl = page.finalUrl;
        }
        mergeList(extractBusinessEmailsFromHtml(page.html, page.finalUrl, safe.domain));
      }
    }
  }

  // Phase B: Fast parallel D2C / Shopify contact & statutory policy fallback whenever no
  // deliverable business email was found yet (or when a heavy homepage timed out).
  if (!hasDeliverableEmail()) {
    const probeTimeout = Math.min(subpageTimeoutMs, 2600);
    const fallbackUrls = D2C_CONTACT_AND_POLICY_PATHS
      .map((path) => `${canonicalOrigin}${path}`)
      .filter((u) => !visitedNormalized.has(normalizeKey(u)));

    const probeResults = await Promise.all(
      fallbackUrls.map((pageUrl) => fetchPublicHtmlSafely(pageUrl, probeTimeout, true)),
    );
    for (const page of probeResults) {
      if (!page) continue;
      crawledPages.push(page.finalUrl);
      if (!contactPageUrl && /contact/i.test(page.finalUrl)) {
        contactPageUrl = page.finalUrl;
      }
      mergeList(extractBusinessEmailsFromHtml(page.html, page.finalUrl, safe.domain));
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
