import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRfc2822RawEmail,
  decodeBase64UrlUtf8,
  formatDriveMimeLabel,
  validateCalendarEventInput,
  validateEmailComposeInput,
} from './googleWorkspace';

test('validateEmailComposeInput enforces recipient, header-injection safety, subject, and body', () => {
  assert.equal(validateEmailComposeInput({ to: 'bad-email', subject: 'Hi', body: 'Test' }).ok, false);
  assert.equal(
    validateEmailComposeInput({ to: 'user@example.com\r\nBcc:evil@x.com', subject: 'Hi', body: 'Test' }).ok,
    false,
  );
  const ok = validateEmailComposeInput({
    to: 'team@example.com',
    subject: 'Weekly Status',
    body: 'All checks passed.',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.data?.to, 'team@example.com');
});

test('buildRfc2822RawEmail encodes UTF-8 content into reversible base64url MIME payload', () => {
  const raw = buildRfc2822RawEmail({
    to: 'dev@example.com',
    subject: 'Sprint Update 🚀',
    body: 'Line 1\nLine 2 — ₹1,200',
  });
  assert.equal(raw.includes('+'), false);
  assert.equal(raw.includes('/'), false);
  const decoded = decodeBase64UrlUtf8(raw);
  assert.match(decoded, /^To: dev@example\.com/m);
  assert.match(decoded, /Subject: Sprint Update 🚀/);
  assert.match(decoded, /Line 2 — ₹1,200/);
});

test('validateCalendarEventInput checks date/time ordering and produces ISO timestamps', () => {
  assert.equal(
    validateCalendarEventInput({
      summary: 'Sync',
      date: '2026-12-15',
      startTime: '14:00',
      endTime: '13:00',
    }).ok,
    false,
  );

  const ok = validateCalendarEventInput({
    summary: 'Design Review',
    date: '2026-12-15',
    startTime: '10:00',
    endTime: '11:00',
    location: 'Meet',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.data?.summary, 'Design Review');
  assert.ok(ok.data?.startDateTime.endsWith('Z'));
});

test('formatDriveMimeLabel maps Google Workspace MIME types cleanly', () => {
  assert.equal(formatDriveMimeLabel('application/vnd.google-apps.document'), 'Google Doc');
  assert.equal(formatDriveMimeLabel('application/vnd.google-apps.spreadsheet'), 'Google Sheet');
  assert.equal(formatDriveMimeLabel('application/vnd.google-apps.folder'), 'Folder');
  assert.equal(formatDriveMimeLabel('application/pdf'), 'PDF');
});
