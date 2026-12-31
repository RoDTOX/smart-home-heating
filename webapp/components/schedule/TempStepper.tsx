import React, { useEffect, useState } from 'react';
import { clamp, round1, TARGET_MAX_C, TARGET_MIN_C } from '../../engine/heatingEngine';
import { HoldRepeatButton } from '../controls';

interface TempInputProps {
  value: number;
  ariaLabel: string;
  onChange: (nextVal: number) => void;
  disabled?: boolean;
  className?: string;
}

export const TempInput: React.FC<TempInputProps> = ({
  value,
  ariaLabel,
  onChange,
  disabled = false,
  className,
}) => {
  const [draft, setDraft] = useState(value.toFixed(1));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value.toFixed(1));
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    const parsed = Number(raw.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setDraft(value.toFixed(1));
      return;
    }
    const clamped = round1(clamp(parsed, TARGET_MIN_C, TARGET_MAX_C));
    onChange(clamped);
    setDraft(clamped.toFixed(1));
  };

  return (
    <input
      type="number"
      step="0.1"
      min={TARGET_MIN_C}
      max={TARGET_MAX_C}
      aria-label={ariaLabel}
      disabled={disabled}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const parsed = Number(nextRaw.replace(',', '.'));
        if (Number.isFinite(parsed) && parsed >= TARGET_MIN_C && parsed <= TARGET_MAX_C) {
          onChange(round1(parsed));
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      className={`font-mono-tabular min-h-[44px] rounded-xl border px-2 py-1.5 text-center text-sm font-bold focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 md:min-h-[38px] md:text-xs ${className ?? 'w-[68px]'}`}
      style={{
        background: 'var(--elev)',
        borderColor: focused ? 'var(--heat)' : 'var(--border)',
        color: 'var(--fg)',
      }}
    />
  );
};

interface Time24InputProps {
  value: string;
  ariaLabel: string;
  onChange: (nextTime: string) => void;
  disabled?: boolean;
  className?: string;
}

export const Time24Input: React.FC<Time24InputProps> = ({
  value,
  ariaLabel,
  onChange,
  disabled = false,
  className,
}) => {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);

  const commit = (raw: string) => {
    const clean = raw.trim().replace('.', ':');
    const match = clean.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!match) {
      setDraft(value);
      return;
    }
    const h = clamp(Number(match[1]), 0, 23);
    const m = clamp(Number(match[2]), 0, 59);
    const formatted = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    onChange(formatted);
    setDraft(formatted);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      maxLength={5}
      placeholder="HH:MM"
      aria-label={ariaLabel}
      disabled={disabled}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(nextRaw)) {
          onChange(nextRaw);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      className={`font-mono-tabular min-h-[44px] rounded-xl border px-2.5 py-1.5 text-center text-sm font-bold focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 md:min-h-[38px] md:text-xs ${className ?? 'w-[74px]'}`}
      style={{
        background: 'var(--elev)',
        borderColor: focused ? 'var(--heat)' : 'var(--border)',
        color: 'var(--fg)',
      }}
    />
  );
};

interface TempStepperProps {
  value: number;
  step?: number;
  min?: number;
  max?: number;
  ariaLabelPrefix: string;
  inputAriaLabel: string;
  onChange: (nextVal: number) => void;
  disabled?: boolean;
  inputClassName?: string;
}

export const TempStepper: React.FC<TempStepperProps> = ({
  value,
  step = 0.1,
  min = TARGET_MIN_C,
  max = TARGET_MAX_C,
  ariaLabelPrefix,
  inputAriaLabel,
  onChange,
  disabled = false,
  inputClassName = 'w-[66px]',
}) => (
  <div className="flex shrink-0 items-center gap-1.5">
    <HoldRepeatButton
      label={`Scade ${ariaLabelPrefix}`}
      disabled={disabled}
      onStep={() => onChange(round1(clamp(value - step, min, max)))}
      className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border text-base font-bold disabled:cursor-not-allowed disabled:opacity-50"
      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
    >
      −
    </HoldRepeatButton>
    <TempInput
      value={value}
      ariaLabel={inputAriaLabel}
      disabled={disabled}
      onChange={onChange}
      className={inputClassName}
    />
    <HoldRepeatButton
      label={`Crește ${ariaLabelPrefix}`}
      disabled={disabled}
      onStep={() => onChange(round1(clamp(value + step, min, max)))}
      className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border text-base font-bold disabled:cursor-not-allowed disabled:opacity-50"
      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
    >
      +
    </HoldRepeatButton>
  </div>
);
