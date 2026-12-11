import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPublicSeoPageSlug,
  renderPublicSeoPage,
  renderRobotsTxt,
  renderSitemapXml,
} from './publicPages.ts';

test('publicPages renders crawlable SEO HTML for all legal and product routes without AI Studio references', () => {
  const slugs = ['overview', 'docs', 'pricing', 'privacy', 'terms'] as const;
  for (const slug of slugs) {
    assert.equal(isPublicSeoPageSlug(slug), true);
    const html = renderPublicSeoPage(slug, 'https://www.agentkova.com');
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /<a href="\/privacy"/);
    assert.match(html, /<a href="\/terms"/);
    assert.match(html, /application\/ld\+json/);
    assert.equal(/ai studio/i.test(html), false);
  }
  assert.equal(isPublicSeoPageSlug('unknown-route'), false);
});

test('renderRobotsTxt and renderSitemapXml expose public indexable URLs cleanly', () => {
  const robots = renderRobotsTxt('https://www.agentkova.com');
  assert.match(robots, /Sitemap: https:\/\/www\.agentkova\.com\/sitemap\.xml/);
  assert.match(robots, /Disallow: \/api\//);

  const sitemap = renderSitemapXml('https://www.agentkova.com');
  assert.match(sitemap, /<loc>https:\/\/www\.agentkova\.com\/privacy<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/www\.agentkova\.com\/terms<\/loc>/);
});
