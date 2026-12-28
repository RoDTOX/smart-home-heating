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

const TOUCH_HOLD_MS = 4000;

/**
 * Mouse hover and smooth 60fps finger scrubbing along the X axis.
 * Uses `touch-action: none` on the chart plot overlay so Android Chrome and iOS Safari
 * never hijack horizontal drags after 3-4 samples with `pointercancel`.
 */
export function useChartScrub(n: number, layout: 'slots' | 'edges') {
  const [idx, setIdx] = useState<number | null>(null);
  const timer = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const updateAtClientX = (el: SVGRectElement, clientX: number) => {
    if (n < 1) return;
    clearTimer();
    const box = el.getBoundingClientRect();
    if (box.width <= 0) return;
    setIdx(scrubIndex((clientX - box.left) / box.width, n, layout));
  };

  const onPointerDown = (e: React.PointerEvent<SVGRectElement>) => {
    if (n < 1) return;
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
    e.stopPropagation();
    updateAtClientX(e.currentTarget, e.clientX);
  };

  const onPointerMove = (e: React.PointerEvent<SVGRectElement>) => {
    if (n < 1) return;
    if (e.pointerType !== 'mouse' && !draggingRef.current) return;
    e.stopPropagation();
    updateAtClientX(e.currentTarget, e.clientX);
  };

  const finishTouch = (e: React.PointerEvent<SVGRectElement>) => {
    draggingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore if unsupported
    }
    if (e.pointerType !== 'mouse') {
      clearTimer();
      timer.current = window.setTimeout(() => setIdx(null), TOUCH_HOLD_MS);
    }
  };

  const leave = (e: React.PointerEvent<SVGRectElement>) => {
    if (e.pointerType === 'mouse') {
      clearTimer();
      setIdx(null);
      return;
    }
    if (draggingRef.current) return;
    clearTimer();
    timer.current = window.setTimeout(() => setIdx(null), TOUCH_HOLD_MS);
  };

  return {
    hoverIdx: idx !== null && idx < n ? idx : null,
    overlayProps: {
      fill: 'transparent',
      style: {
        touchAction: 'none',
        cursor: 'crosshair',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTapHighlightColor: 'transparent',
      } as React.CSSProperties,
      onPointerDown,
      onPointerMove,
      onPointerUp: finishTouch,
      onPointerLeave: leave,
      onPointerCancel: finishTouch,
    },
  };
}
