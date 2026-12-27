import { useEffect, useRef, useState } from 'react';
import type React from 'react';

/**
 * Real pixel size of a chart box. Drawing 1:1 (instead of scaling a fixed viewBox) keeps axis labels readable on
 * phones and wall tablets and lets the plot use the full card width.
 */
export function useBoxSize(fallbackW: number, fallbackH: number): [React.RefObject<HTMLDivElement | null>, number, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: fallbackW, h: fallbackH });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0 && h > 0) setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size.w, size.h];
}

/** Index of the sample under the pointer. `slots`: samples centred in n equal columns; `edges`: first/last sample on the plot edges. */
export function scrubIndex(frac: number, n: number, layout: 'slots' | 'edges'): number {
  const f = Math.max(0, Math.min(1, frac));
  const raw = layout === 'slots' ? Math.floor(f * n) : Math.round(f * (n - 1));
  return Math.max(0, Math.min(n - 1, raw));
}

/** Evenly spaced sample indexes for x labels, first and last included, never closer than the label width. */
export function labelTicks(n: number, plotWidth: number, maxLabels = 5): number[] {
  if (n <= 1) return n === 1 ? [0] : [];
  const count = Math.max(2, Math.min(maxLabels, n, Math.floor(plotWidth / 58) + 1));
  return Array.from({ length: count }, (_, k) => Math.round((k * (n - 1)) / (count - 1)));
}

const TOUCH_HOLD_MS = 3000;

/** Mouse hover and finger scrubbing with one overlay; vertical page scroll keeps working on touch. */
export function useChartScrub(n: number, layout: 'slots' | 'edges') {
  const [idx, setIdx] = useState<number | null>(null);
  const timer = useRef<number | null>(null);
  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const update = (e: React.PointerEvent<SVGRectElement>) => {
    if (n < 1) return;
    clearTimer();
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    setIdx(scrubIndex((e.clientX - box.left) / box.width, n, layout));
  };
  const leave = (e: React.PointerEvent<SVGRectElement>) => {
    clearTimer();
    if (e.pointerType === 'mouse') setIdx(null);
    else timer.current = window.setTimeout(() => setIdx(null), TOUCH_HOLD_MS);
  };

  return {
    hoverIdx: idx !== null && idx < n ? idx : null,
    overlayProps: {
      fill: 'transparent',
      style: { touchAction: 'pan-y' } as React.CSSProperties,
      onPointerDown: update,
      onPointerMove: update,
      onPointerLeave: leave,
      onPointerCancel: leave,
    },
  };
}
