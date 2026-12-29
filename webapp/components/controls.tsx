import React, { useEffect, useRef, useState } from 'react';

const REPEAT_DELAY_MS = 420;
const REPEAT_EVERY_MS = 110;
const CONFIRM_HOLD_MS = 900;
const CONFIRM_KEY_WINDOW_MS = 4000;

interface HoldRepeatButtonProps {
  onStep: () => void;
  disabled?: boolean;
  label: string;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

/**
 * Tap = one step, press and hold = repeated steps. The first step waits for the click, so a scroll that starts on
 * the button never changes the temperature.
 */
export const HoldRepeatButton: React.FC<HoldRepeatButtonProps> = ({
  onStep,
  disabled = false,
  label,
  className = '',
  style,
  children,
}) => {
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const timer = useRef<number | null>(null);
  const repeated = useRef(false);

  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  const repeat = () => {
    if (disabledRef.current) {
      stop();
      return;
    }
    repeated.current = true;
    stepRef.current();
    timer.current = window.setTimeout(repeat, REPEAT_EVERY_MS);
  };

  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        stop();
        repeated.current = false;
        timer.current = window.setTimeout(repeat, REPEAT_DELAY_MS);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        stop();
        if (!repeated.current) onStep();
        repeated.current = false;
      }}
      className={`sh-spring-tap sh-no-callout ${className}`}
      style={style}
    >
      {children}
    </button>
  );
};

interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  disabled?: boolean;
  label: string;
  icon?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

/** Destructive action: press and hold with mouse or finger; with keyboard or screen reader, activate twice. */
export const HoldToConfirmButton: React.FC<HoldToConfirmButtonProps> = ({
  onConfirm,
  disabled = false,
  label,
  icon,
  className = '',
  style,
}) => {
  const [phase, setPhase] = useState<'idle' | 'holding' | 'hint' | 'armed'>('idle');
  const holdTimer = useRef<number | null>(null);
  const resetTimer = useRef<number | null>(null);
  const confirmed = useRef(false);

  const clearTimers = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    holdTimer.current = null;
    resetTimer.current = null;
  };
  useEffect(() => clearTimers, []);

  const showFor = (next: 'hint' | 'armed', ms: number) => {
    clearTimers();
    setPhase(next);
    resetTimer.current = window.setTimeout(() => setPhase('idle'), ms);
  };
  const cancelHold = () => {
    if (holdTimer.current === null) return;
    clearTimers();
    setPhase('idle');
  };

  const text =
    phase === 'armed' ? 'Apasă din nou' : phase === 'hint' ? 'Ține apăsat' : label;

  return (
    <button
      type="button"
      disabled={disabled}
      aria-live="polite"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        clearTimers();
        confirmed.current = false;
        setPhase('holding');
        holdTimer.current = window.setTimeout(() => {
          holdTimer.current = null;
          confirmed.current = true;
          setPhase('idle');
          onConfirm();
        }, CONFIRM_HOLD_MS);
      }}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (confirmed.current) {
          confirmed.current = false;
          return;
        }
        if (e.detail !== 0) {
          showFor('hint', 1800);
          return;
        }
        if (phase === 'armed') {
          clearTimers();
          setPhase('idle');
          onConfirm();
        } else {
          showFor('armed', CONFIRM_KEY_WINDOW_MS);
        }
      }}
      className={`sh-no-callout relative overflow-hidden ${className}`}
      style={style}
    >
      <span
        aria-hidden="true"
        className={`sh-hold-fill ${phase === 'holding' ? 'sh-hold-fill-on' : ''}`}
      />
      <span className="relative inline-flex items-center gap-1.5">
        {icon}
        <span>{text}</span>
      </span>
    </button>
  );
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Esc closes, Tab stays inside, and focus returns to the control that opened the dialog. */
export function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const opener = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Read during render: autoFocus fields take the focus before effects run
  if (open && !wasOpen.current) opener.current = document.activeElement;
  wasOpen.current = open;

  useEffect(() => {
    if (!open) return;
    const box = ref.current;
    if (box && !box.contains(document.activeElement)) {
      box.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !box) return;
      const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !box.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !box.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
    };
  }, [open]);

  return ref;
}

/**
 * Compact flame with a clock badge in the bottom-right corner.
 * Signals a zone/boiler in TPI pause, fail-safe pause, or waiting on interlock/anti-cycle.
 */
export const FlameClockIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M9.5 19.5c-3.1-.7-5-3.2-5-6.2 0-2.7 1.7-5 3.4-6.7.8-.8 1.6-2 1.9-3.1 1.7 1.3 2.9 3.1 3.3 5 .7-.5 1.1-1.3 1.3-2.1 1.2 1.1 2.2 2.5 2.7 4" />
    <circle cx="17.5" cy="17" r="4.5" fill="var(--surface)" stroke="currentColor" strokeWidth={1.7} />
    <path d="M17.5 14.9V17l1.4 1" strokeWidth={1.7} />
  </svg>
);

interface AutoScrollTextProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  as?: 'span' | 'div' | 'p';
}

/**
 * Single-line text that gently scrolls back and forth only when it overflows its container.
 * When it fits, renders completely static with zero animation.
 */
export const AutoScrollText: React.FC<AutoScrollTextProps> = ({
  children,
  className = '',
  style,
  title,
  as = 'span',
}) => {
  const boxRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const inner = innerRef.current;
    if (!box || !inner) return;

    const measure = () => {
      const diff = Math.ceil(inner.scrollWidth - box.clientWidth);
      if (diff > 2) {
        const dur = Math.max(4.5, Math.min(18, diff / 26 + 3.2)).toFixed(2);
        box.style.setProperty('--sh-scroll-dist', `-${diff + 6}px`);
        box.style.setProperty('--sh-scroll-dur', `${dur}s`);
        box.classList.add('sh-scroll-text-active');
      } else {
        box.classList.remove('sh-scroll-text-active');
        box.style.removeProperty('--sh-scroll-dist');
        box.style.removeProperty('--sh-scroll-dur');
      }
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) {
      ro.observe(box);
      ro.observe(inner);
    }
    return () => {
      ro?.disconnect();
    };
  }, [children]);

  const Tag = as;
  const setBoxRef = (el: HTMLElement | null) => {
    (boxRef as React.MutableRefObject<HTMLElement | null>).current = el;
  };
  const resolvedTitle = title ?? (typeof children === 'string' ? children : undefined);

  return (
    <Tag
      ref={setBoxRef}
      className={`sh-scroll-text ${className}`}
      style={style}
      title={resolvedTitle}
    >
      <span ref={innerRef} className="sh-scroll-text-inner">
        {children}
      </span>
    </Tag>
  );
};
