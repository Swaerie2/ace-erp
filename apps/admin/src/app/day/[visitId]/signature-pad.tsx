"use client";

import {
  SIGNATURE_HEIGHT,
  SIGNATURE_MAX_POINTS,
  SIGNATURE_MAX_STROKES,
  SIGNATURE_WIDTH,
  strokesToPath,
  type SignatureStrokes,
} from "@ace/core/jobs-client";
import { useRef, useState, type PointerEvent } from "react";
import { dayButtonClass } from "../_lib/ui";

/** Points closer than this (in signature units) to the last one are skipped, to keep signatures small. */
const MIN_STEP = 2;

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, Math.round(value)));

/**
 * A finger signature box (pointer events, so it works with a finger, a pen or a mouse) with Clear. The
 * strokes go into a hidden box `name` as JSON, in the same 600 x 200 units core checks.
 */
export function SignaturePad({
  name,
  label,
  error,
  disabled = false,
}: {
  name: string;
  /** What the box is for, read out by screen readers. */
  label: string;
  error?: string | undefined;
  disabled?: boolean;
}) {
  const [strokes, setStrokes] = useState<SignatureStrokes>([]);
  const drawing = useRef(false);
  const boxRef = useRef<SVGSVGElement>(null);

  const pointFrom = (event: PointerEvent<SVGSVGElement>): [number, number] | null => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    return [
      clamp(((event.clientX - box.left) / box.width) * SIGNATURE_WIDTH, SIGNATURE_WIDTH),
      clamp(((event.clientY - box.top) / box.height) * SIGNATURE_HEIGHT, SIGNATURE_HEIGHT),
    ];
  };

  const total = strokes.reduce((sum, s) => sum + s.length, 0);

  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || strokes.length >= SIGNATURE_MAX_STROKES || total >= SIGNATURE_MAX_POINTS)
      return;
    const point = pointFrom(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    setStrokes((current) => [...current, [point]]);
  };

  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return;
    const point = pointFrom(event);
    if (!point) return;
    setStrokes((current) => {
      const count = current.reduce((sum, s) => sum + s.length, 0);
      const last = current[current.length - 1];
      const previous = last?.[last.length - 1];
      if (!last || !previous || count >= SIGNATURE_MAX_POINTS) return current;
      const dx = Math.abs(point[0] - (previous[0] ?? 0));
      const dy = Math.abs(point[1] - (previous[1] ?? 0));
      if (dx < MIN_STEP && dy < MIN_STEP) return current;
      return [...current.slice(0, -1), [...last, point]];
    });
  };

  const end = () => {
    drawing.current = false;
  };

  return (
    <div className="space-y-2">
      <svg
        ref={boxRef}
        viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}
        role="img"
        aria-label={label}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className={`block h-auto w-full touch-none rounded-lg bg-white ring-1 ${error ? "ring-red-400" : "ring-charcoal/20"} ${disabled ? "opacity-60" : "cursor-crosshair"}`}
      >
        <line
          x1={20}
          x2={SIGNATURE_WIDTH - 20}
          y1={SIGNATURE_HEIGHT - 40}
          y2={SIGNATURE_HEIGHT - 40}
          stroke="currentColor"
          className="text-charcoal/20"
          strokeWidth={2}
        />
        {strokes.length > 0 ? (
          <path
            d={strokesToPath(strokes)}
            fill="none"
            stroke="currentColor"
            className="text-charcoal"
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
      </svg>
      <input type="hidden" name={name} value={strokes.length > 0 ? JSON.stringify(strokes) : ""} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-charcoal/60">Sign with a finger in the box.</p>
        <button
          type="button"
          onClick={() => setStrokes([])}
          disabled={disabled || strokes.length === 0}
          className={dayButtonClass}
        >
          Clear<span className="sr-only">: {label}</span>
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
