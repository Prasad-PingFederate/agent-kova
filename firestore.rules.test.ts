import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BLUEPRINT_LIMITS, isValidEntityId, validateMemoryInput } from './src/lib/agentEngine';

const rulesContent = fs.readFileSync('./firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('./firebase-blueprint.json', 'utf8'));

test('firestore.rules enforces default-deny catch-all and verified ownership', () => {
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /request\.auth\.uid == userId/);
});

test('every collection in firebase-blueprint.json has a matching rules block and validator', () => {
  const collections = Object.keys(blueprint.firestore);
  assert.equal(collections.length, 7);
  for (const col of ['settings', 'sessions', 'messages', 'memories', 'skills', 'automations', 'artifacts']) {
    assert.match(rulesContent, new RegExp(`match /${col}/\\{`));
  }
});

test('Dirty Dozen security invariants hold in rules and blueprint validators', () => {
  // 1. Path ID poisoning blocked
  assert.equal(isValidEntityId('../evil-path'), false);
  assert.equal(isValidEntityId('a'.repeat(129)), false);
  assert.match(rulesContent, /isValidId\(/);

  // 2. Oversized string denial-of-wallet blocked
  const hugeTitle = 'x'.repeat(BLUEPRINT_LIMITS.MEMORY_TITLE_MAX + 1);
  assert.equal(
    validateMemoryInput({ title: hugeTitle, content: 'ok', category: 'fact', tags: [] }).ok,
    false,
  );

  // 3. Shadow field injection blocked via hasOnly + affectedKeys().hasOnly
  assert.match(rulesContent, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /affectedKeys\(\)\.hasOnly\(/);

  // 4. Terminal state lock on archived sessions
  assert.match(rulesContent, /existing\(\)\.status != 'archived'/);

  // 5. Master Gate parent session check on messages subcollection
  assert.match(rulesContent, /exists\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\/sessions\/\$\(sessionId\)\)/);

  // 6. Strict server timestamp integrity
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
});
