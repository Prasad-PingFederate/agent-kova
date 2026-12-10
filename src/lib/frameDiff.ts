import type { VisionTokenMode } from './types.ts';

export interface VisionPresetConfig {
  mode: VisionTokenMode;
  label: string;
  shortLabel: string;
  maxDim: number;
  jpegQuality: number;
  summary: string;
}

export const VISION_TOKEN_PRESETS: Record<VisionTokenMode, VisionPresetConfig> = {
  eco: {
    mode: 'eco',
    label: 'Eco · Low Token',
    shortLabel: 'Eco',
    maxDim: 768,
    jpegQuality: 0.62,
    summary: '768px · Low media resolution · Fast reasoning (~70% fewer tokens)',
  },
  balanced: {
    mode: 'balanced',
    label: 'Balanced',
    shortLabel: 'Balanced',
    maxDim: 1024,
    jpegQuality: 0.72,
    summary: '1024px · Medium detail · Fast reasoning',
  },
  crisp: {
    mode: 'crisp',
    label: 'Crisp · High Detail',
    shortLabel: 'Crisp',
    maxDim: 1440,
    jpegQuality: 0.82,
    summary: '1440px · High detail for dense code or small terminal logs',
  },
};

export const FINGERPRINT_WIDTH = 16;
export const FINGERPRINT_HEIGHT = 9;
export const DEFAULT_IDLE_THRESHOLD_PERCENT = 1.5;

/**
 * Converts a 16x9 RGBA pixel buffer into a compact 144-byte grayscale luminance signature.
 */
export function computeFingerprintFromRgba(rgba: ArrayLike<number>): number[] {
  const expectedLen = FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT * 4;
  if (!rgba || rgba.length < expectedLen) return [];
  const luma: number[] = new Array(FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT);
  for (let i = 0, p = 0; p < luma.length; i += 4, p++) {
    // Rec. 709 integer approximation
    luma[p] = Math.round(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
  }
  return luma;
}

/**
 * Computes mean absolute percentage difference (0-100) between two grayscale frame signatures.
 */
export function computeFrameDeltaPercent(prev: number[], next: number[]): number {
  if (!prev.length || prev.length !== next.length) return 100;
  let totalDiff = 0;
  for (let i = 0; i < prev.length; i++) {
    totalDiff += Math.abs(prev[i] - next[i]);
  }
  return (totalDiff / (prev.length * 255)) * 100;
}

/**
 * Decides whether an auto-monitor cycle can safely skip the vision API call (0 tokens spent)
 * because the screen has not materially changed since the last scan.
 */
export function shouldSkipUnchangedFrame(
  prev: number[] | null,
  next: number[],
  thresholdPercent = DEFAULT_IDLE_THRESHOLD_PERCENT,
): { skip: boolean; deltaPercent: number } {
  if (!prev || prev.length === 0 || next.length === 0) {
    return { skip: false, deltaPercent: 100 };
  }
  const deltaPercent = computeFrameDeltaPercent(prev, next);
  return {
    skip: deltaPercent < thresholdPercent,
    deltaPercent: Math.round(deltaPercent * 100) / 100,
  };
}
