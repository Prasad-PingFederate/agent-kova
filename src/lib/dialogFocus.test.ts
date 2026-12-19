import assert from 'node:assert/strict';
import test from 'node:test';
import { computeNextFocusIndex, shouldWrapDialogFocus } from './dialogFocus.ts';

test('computeNextFocusIndex cycles forward and backward cleanly', () => {
  assert.equal(computeNextFocusIndex({ count: 0, currentIndex: 0, shiftKey: false }), -1);
  assert.equal(computeNextFocusIndex({ count: 3, currentIndex: 0, shiftKey: false }), 1);
  assert.equal(computeNextFocusIndex({ count: 3, currentIndex: 2, shiftKey: false }), 0);
  assert.equal(computeNextFocusIndex({ count: 3, currentIndex: 0, shiftKey: true }), 2);
  assert.equal(computeNextFocusIndex({ count: 3, currentIndex: 2, shiftKey: true }), 1);
  assert.equal(computeNextFocusIndex({ count: 3, currentIndex: -1, shiftKey: false }), 0);
  assert.equal(computeNextFocusIndex({ count: 3, currentIndex: -1, shiftKey: true }), 2);
});

test('shouldWrapDialogFocus only intercepts boundary Tab presses', () => {
  assert.equal(shouldWrapDialogFocus({ count: 0, currentIndex: -1, shiftKey: false }), true);
  assert.equal(shouldWrapDialogFocus({ count: 3, currentIndex: -1, shiftKey: false }), true);
  assert.equal(shouldWrapDialogFocus({ count: 3, currentIndex: 0, shiftKey: true }), true);
  assert.equal(shouldWrapDialogFocus({ count: 3, currentIndex: 0, shiftKey: false }), false);
  assert.equal(shouldWrapDialogFocus({ count: 3, currentIndex: 1, shiftKey: false }), false);
  assert.equal(shouldWrapDialogFocus({ count: 3, currentIndex: 1, shiftKey: true }), false);
  assert.equal(shouldWrapDialogFocus({ count: 3, currentIndex: 2, shiftKey: false }), true);
  assert.equal(shouldWrapDialogFocus({ count: 3, currentIndex: 2, shiftKey: true }), false);
});
