import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGitBranchName, validateGitHubRepoSlug } from './githubSync';

test('validateGitHubRepoSlug normalizes GitHub URLs and rejects invalid slugs', () => {
  const fromUrl = validateGitHubRepoSlug('https://github.com/acme/kova-app.git');
  assert.equal(fromUrl.ok, true);
  assert.equal(fromUrl.owner, 'acme');
  assert.equal(fromUrl.repo, 'kova-app');

  const fromSlug = validateGitHubRepoSlug('octocat/hello-world');
  assert.equal(fromSlug.ok, true);
  assert.equal(fromSlug.owner, 'octocat');

  assert.equal(validateGitHubRepoSlug('onlyonepart').ok, false);
  assert.equal(validateGitHubRepoSlug('a/b/c').ok, false);
});

test('validateGitBranchName validates git ref rules cleanly', () => {
  assert.equal(validateGitBranchName('feat/google-workspace').ok, true);
  assert.equal(validateGitBranchName('main..dev').ok, false);
  assert.equal(validateGitBranchName('has space').ok, false);
  assert.equal(validateGitBranchName('').ok, false);
});
