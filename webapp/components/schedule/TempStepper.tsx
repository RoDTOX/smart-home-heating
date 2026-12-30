import React, { useEffect, useState } from 'react';
import { clamp, round1, TARGET_MAX_C, TARGET_MIN_C } from '../../engine/heatingEngine';

interface TempInputProps {
  value: number;
  ariaLabel: string;
  onChange: (nextVal: number) => void;
  className?: string;
}

export const TempInput: React.FC<TempInputProps> = ({ value, ariaLabel, onChange, className }) => {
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
      className={`font-mono-tabular rounded-xl border px-2 py-1.5 text-center text-xs font-bold focus:outline-none ${className ?? 'w-[68px]'}`}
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
  className?: string;
}

export const Time24Input: React.FC<Time24InputProps> = ({ value, ariaLabel, onChange, className }) => {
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
      className={`font-mono-tabular rounded-xl border px-2.5 py-1.5 text-center text-xs font-bold focus:outline-none ${className ?? 'w-[74px]'}`}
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
  inputClassName = 'w-[62px]',
}) => (
  <div className="flex shrink-0 items-center gap-1">
    <button
      type="button"
      aria-label={`Scade ${ariaLabelPrefix}`}
      onClick={() => onChange(round1(clamp(value - step, min, max)))}
      className="flex h-8 w-8 items-center justify-center rounded-lg border font-bold"
      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
    >
      −
    </button>
    <TempInput
      value={value}
      ariaLabel={inputAriaLabel}
      onChange={onChange}
      className={inputClassName}
    />
    <button
      type="button"
      aria-label={`Crește ${ariaLabelPrefix}`}
      onClick={() => onChange(round1(clamp(value + step, min, max)))}
      className="flex h-8 w-8 items-center justify-center rounded-lg border font-bold"
      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
    >
      +
    </button>
  </div>
);
