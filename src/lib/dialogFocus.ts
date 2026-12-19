/**
 * Pure keyboard focus-cycling helpers for accessible modal dialogs.
 */
export function computeNextFocusIndex(options: {
  count: number;
  currentIndex: number;
  shiftKey: boolean;
}): number {
  const { count, currentIndex, shiftKey } = options;
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) {
    return shiftKey ? count - 1 : 0;
  }
  if (shiftKey) {
    return currentIndex === 0 ? count - 1 : currentIndex - 1;
  }
  return currentIndex === count - 1 ? 0 : currentIndex + 1;
}

export function shouldWrapDialogFocus(options: {
  count: number;
  currentIndex: number;
  shiftKey: boolean;
}): boolean {
  const { count, currentIndex, shiftKey } = options;
  if (count <= 0) return true;
  if (currentIndex === -1) return true;
  if (shiftKey && currentIndex === 0) return true;
  if (!shiftKey && currentIndex === count - 1) return true;
  return false;
}

export const FOCUSABLE_DIALOG_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');
