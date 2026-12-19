import { useEffect, useRef } from 'react';
import {
  computeNextFocusIndex,
  FOCUSABLE_DIALOG_SELECTOR,
  shouldWrapDialogFocus,
} from '../lib/dialogFocus';

interface UseDialogFocusTrapOptions {
  open: boolean;
  onClose: () => void;
  disabled?: boolean;
}

/**
 * Traps keyboard Tab/Shift+Tab navigation inside an open dialog, handles Escape close,
 * and restores focus back to the element that triggered the modal.
 */
export function useDialogFocusTrap<T extends HTMLElement = HTMLDivElement>({
  open,
  onClose,
  disabled = false,
}: UseDialogFocusTrapOptions) {
  const containerRef = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const container = containerRef.current;

    const getFocusable = (): HTMLElement[] => {
      if (!container) return [];
      return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_DIALOG_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
    };

    // Focus the first interactive control on open if focus isn't already inside
    if (container && (!document.activeElement || !container.contains(document.activeElement))) {
      const items = getFocusable();
      if (items.length > 0) {
        items[0].focus();
      } else {
        if (!container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        container.focus();
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disabled) {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key !== 'Tab' || !container) return;

      const items = getFocusable();
      if (items.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const currentIndex = active ? items.indexOf(active) : -1;

      if (shouldWrapDialogFocus({ count: items.length, currentIndex, shiftKey: e.shiftKey })) {
        e.preventDefault();
        const nextIndex = computeNextFocusIndex({
          count: items.length,
          currentIndex,
          shiftKey: e.shiftKey,
        });
        if (nextIndex >= 0 && items[nextIndex]) {
          items[nextIndex].focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open, disabled]);

  return containerRef;
}
