import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyGrowthDigestEmail,
  buildDailyWebhookPayload,
  createBharatBazaroPresetProfile,
  createDefaultUserGrowthProfile,
  formatScheduleLabel,
  GROWTH_BLUEPRINT_LIMITS,
  isDailyRunDue,
  sanitizeGrowthProfile,
} from './growthAutomationEngine.ts';
import { createSeedImpulseDeals } from './bharatBazaroEngine.ts';

test('createDefaultUserGrowthProfile gives universal defaults to general users and BharatBazaro preset to owner', () => {
  const generic = createDefaultUserGrowthProfile('alex@startup.io');
  assert.equal(generic.currency, 'USD');
  assert.equal(generic.category, 'custom_niche');
  assert.equal(generic.dailyDigestEmail, 'alex@startup.io');
  assert.equal(generic.affiliateTag, '');
  assert.equal(generic.dailyAutomationEnabled, false);

  const owner = createDefaultUserGrowthProfile('prasadpc2512@gmail.com');
  assert.equal(owner.brandName, 'BharatBazaro');
  assert.equal(owner.siteUrl, 'https://bharatbazaro.com');
  assert.equal(owner.currency, 'INR');
  assert.equal(owner.affiliateTag, 'dammaiprasad-21');
  assert.equal(owner.dailyAutomationEnabled, true);
});

test('sanitizeGrowthProfile clamps all strings and numbers to Firestore blueprint limits', () => {
  const sanitized = sanitizeGrowthProfile({
    brandName: 'X'.repeat(200),
    niche: 'N'.repeat(300),
    affiliateTag: 'tag-123!@#$%',
    maxPrice: 9999999,
    scheduleHourUtc: 48,
    lastRunDateKey: 'not-a-date',
    totalRuns: -5,
    currency: 'INR',
  });

  assert.equal(sanitized.brandName.length, GROWTH_BLUEPRINT_LIMITS.BRAND_NAME_MAX);
  assert.equal(sanitized.niche.length, GROWTH_BLUEPRINT_LIMITS.NICHE_MAX);
  assert.equal(sanitized.affiliateTag, 'tag-123');
  assert.equal(sanitized.maxPrice, 100_000);
  assert.equal(sanitized.scheduleHourUtc, 23);
  assert.equal(sanitized.lastRunDateKey, '');
  assert.equal(sanitized.totalRuns, 0);
});

test('isDailyRunDue respects enabled toggle, UTC date deduplication, and schedule hour', () => {
  const base = createBharatBazaroPresetProfile('owner@example.com');
  base.scheduleHourUtc = 4;
  base.lastRunDateKey = '';

  const beforeSchedule = new Date('2026-12-15T02:30:00.000Z');
  const atSchedule = new Date('2026-12-15T04:05:00.000Z');

  assert.equal(isDailyRunDue(base, beforeSchedule), false);
  assert.equal(isDailyRunDue(base, beforeSchedule, { ignoreScheduleHour: true }), true);
  assert.equal(isDailyRunDue(base, atSchedule), true);

  // Already ran today -> not due
  assert.equal(isDailyRunDue({ ...base, lastRunDateKey: '2026-12-15' }, atSchedule), false);

  // Disabled -> never due
  assert.equal(isDailyRunDue({ ...base, dailyAutomationEnabled: false }, atSchedule), false);
});

test('buildDailyGrowthDigestEmail safely escapes HTML and formats user currency and niche', () => {
  const profile = sanitizeGrowthProfile({
    brandName: 'Glow & <Script> Store',
    siteUrl: 'https://glowstore.example.com',
    niche: 'Organic Skincare & Vitamin C Serums',
    currency: 'USD',
    maxPrice: 35,
  });
  const deals = createSeedImpulseDeals('').slice(0, 2);
  deals[0].priceInr = 24;
  deals[0].title = 'Vitamin C Serum <img src=x onerror=alert(1)>';

  const digest = buildDailyGrowthDigestEmail({
    profile,
    dateKey: '2026-12-15',
    audit: null,
    deals,
    reelScript: 'Hook: Best skincare under $35',
  });

  assert.match(digest.subject, /Glow & <Script> Store/);
  assert.ok(!digest.html.includes('<img src=x onerror=alert(1)>'));
  assert.ok(digest.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(digest.html.includes('$24'));
});

test('buildDailyWebhookPayload and formatScheduleLabel produce clean structured outputs', () => {
  const profile = createBharatBazaroPresetProfile('user@example.com');
  const deals = createSeedImpulseDeals('dammaiprasad-21');
  const payload = buildDailyWebhookPayload({
    profile,
    dateKey: '2026-12-15',
    trigger: 'server_cron',
    audit: null,
    deals,
    reelScript: 'Script text',
  });

  assert.equal(payload.event, 'kova.growth.daily_run');
  assert.equal(payload.trigger, 'server_cron');
  assert.equal((payload.deals as unknown[]).length, 5);
  assert.equal(formatScheduleLabel(3), 'Daily 03:00 UTC (8:30 AM IST)');
});
