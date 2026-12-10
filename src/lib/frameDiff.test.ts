import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFingerprintFromRgba,
  computeFrameDeltaPercent,
  FINGERPRINT_HEIGHT,
  FINGERPRINT_WIDTH,
  shouldSkipUnchangedFrame,
  VISION_TOKEN_PRESETS,
} from './frameDiff.ts';

function makeSolidRgba(r: number, g: number, b: number): Uint8ClampedArray {
  const len = FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT * 4;
  const buf = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf;
}

test('VISION_TOKEN_PRESETS orders maxDim from eco to crisp', () => {
  assert.ok(VISION_TOKEN_PRESETS.eco.maxDim < VISION_TOKEN_PRESETS.balanced.maxDim);
  assert.ok(VISION_TOKEN_PRESETS.balanced.maxDim < VISION_TOKEN_PRESETS.crisp.maxDim);
});

test('shouldSkipUnchangedFrame skips identical or near-identical frames and flags changed frames', () => {
  const frameA = computeFingerprintFromRgba(makeSolidRgba(24, 36, 48));
  const frameB = computeFingerprintFromRgba(makeSolidRgba(25, 37, 49));
  const frameC = computeFingerprintFromRgba(makeSolidRgba(220, 220, 220));

  assert.equal(frameA.length, FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT);
  assert.equal(computeFrameDeltaPercent(frameA, frameA), 0);

  const sameRes = shouldSkipUnchangedFrame(frameA, frameB);
  assert.equal(sameRes.skip, true);
  assert.ok(sameRes.deltaPercent < 1.5);

  const changedRes = shouldSkipUnchangedFrame(frameA, frameC);
  assert.equal(changedRes.skip, false);
  assert.ok(changedRes.deltaPercent > 50);

  const firstScan = shouldSkipUnchangedFrame(null, frameA);
  assert.equal(firstScan.skip, false);
});
