import test from 'node:test';
import assert from 'node:assert/strict';
import { crawlCompanyBusinessEmails } from './salesEmailFinder.ts';

test('crawlCompanyBusinessEmails blocks private, loopback, and metadata URLs before making network requests', async () => {
  await assert.rejects(
    () => crawlCompanyBusinessEmails('http://127.0.0.1:3000'),
    /blocked|public/i,
  );
  await assert.rejects(
    () => crawlCompanyBusinessEmails('http://169.254.169.254/latest/meta-data/'),
    /blocked|public/i,
  );
  await assert.rejects(
    () => crawlCompanyBusinessEmails('http://localhost/admin'),
    /blocked|public/i,
  );
  await assert.rejects(
    () => crawlCompanyBusinessEmails('https://10.0.0.1/secret'),
    /blocked|public/i,
  );
});
