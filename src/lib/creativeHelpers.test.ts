import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePodcastScript, sanitizeSvgMarkup } from './creativeHelpers';

test('sanitizeSvgMarkup strips scripts, event handlers, and javascript URIs while keeping clean SVG', () => {
  const dirty =
    '```svg\n<svg viewBox="0 0 200 100"><script>alert(1)</script><rect width="200" height="100" onclick="evil()" fill="#1D4ED8"/><a href="javascript:alert(2)"><text x="10" y="20">Hi</text></a></svg>\n```';
  const clean = sanitizeSvgMarkup(dirty);
  assert.ok(clean.startsWith('<svg '));
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.ok(clean.includes('xmlns="http://www.w3.org/2000/svg"'));
});

test('parsePodcastScript extracts Alex and Sam alternating turns cleanly', () => {
  const turns = parsePodcastScript(
    'Alex: Welcome back to the Kova brief.\nSam: |yeah| Today we launch workspace tools.\nLet us test it live.',
  );
  assert.equal(turns.length, 3);
  assert.equal(turns[0].speaker, 'Alex');
  assert.equal(turns[1].speaker, 'Sam');
  assert.equal(turns[2].speaker, 'Alex');
});
