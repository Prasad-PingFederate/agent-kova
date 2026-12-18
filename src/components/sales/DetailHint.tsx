import { useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';

interface DetailHintProps {
  title?: string;
  detail: string;
  align?: 'left' | 'center' | 'right';
  side?: 'top' | 'bottom';
  ariaLabel?: string;
}

/**
 * Compact inline info icon that keeps headings and form labels clean,
 * revealing the full explanation cleanly when hovered, focused, or tapped.
 */
export function DetailHint({
  title,
  detail,
  align = 'left',
  side = 'bottom',
  ariaLabel,
}: DetailHintProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const tooltipId = useId();

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleOpen = () => {
    clearCloseTimer();
    setOpen(true);
  };

  const handleScheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 90);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => () => clearCloseTimer(), []);

  const alignClass =
    align === 'right'
      ? 'right-0'
      : align === 'center'
        ? 'left-1/2 -translate-x-1/2'
        : 'left-0';

  const sideClass = side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5';

  return (
    <span
      ref={containerRef}
      onMouseEnter={handleOpen}
      onMouseLeave={handleScheduleClose}
      className="relative inline-flex items-center align-middle shrink-0"
    >
      <button
        type="button"
        aria-label={ariaLabel || (title ? `Details: ${title}` : 'Show details')}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onFocus={handleOpen}
        onBlur={handleScheduleClose}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center justify-center w-4 h-4 rounded text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300 hover:bg-zinc-500/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400 cursor-help transition-colors"
      >
        <Info className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`absolute ${sideClass} ${alignClass} z-50 w-64 sm:w-72 p-2.5 rounded-xl bg-zinc-900 dark:bg-[#222229] text-zinc-100 border border-zinc-700/80 dark:border-white/[0.12] shadow-xl text-left pointer-events-auto`}
        >
          {title && (
            <span className="block text-xs font-semibold text-white mb-0.5">
              {title}
            </span>
          )}
          <span className="block text-xs font-normal text-zinc-300 leading-relaxed whitespace-normal">
            {detail}
          </span>
        </span>
      )}
    </span>
  );
}
