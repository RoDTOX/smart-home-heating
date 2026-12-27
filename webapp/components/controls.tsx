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
