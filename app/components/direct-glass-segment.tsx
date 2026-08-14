"use client";

import {
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

export type DirectGlassOption<T extends string> = {
  value: T;
  label: string;
  disabled?: boolean;
};

type DragState = {
  pointerId: number;
  startX: number;
  startIndex: number;
  trackWidth: number;
  lastX: number;
  lastAt: number;
  velocity: number;
  progress: number;
  moved: boolean;
};

export function DirectGlassSegment<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
}: {
  value: T;
  options: readonly DirectGlassOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const [dragProgress, setDragProgress] = useState<number | null>(null);
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const clamp = (raw: number) => Math.min(options.length - 1, Math.max(0, raw));

  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startIndex: selectedIndex,
      trackWidth: Math.max(1, rect.width - 8),
      lastX: event.clientX,
      lastAt: event.timeStamp,
      velocity: 0,
      progress: selectedIndex,
      moved: false,
    };
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (!active.moved && Math.abs(event.clientX - active.startX) < 8) return;
    if (!active.moved) {
      active.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const step = active.trackWidth / options.length;
    const elapsed = event.timeStamp - active.lastAt;
    if (elapsed > 0) active.velocity = (event.clientX - active.lastX) / elapsed;
    active.lastX = event.clientX;
    active.lastAt = event.timeStamp;
    active.progress = clamp(active.startIndex + (event.clientX - active.startX) / step);
    setDragProgress(active.progress);
  };

  const finish = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!cancelled && active.moved) {
      const step = active.trackWidth / options.length;
      const projected = clamp(active.progress + Math.max(-0.5, Math.min(0.5, (active.velocity / step) * 140)));
      const nextOption = options[Math.round(projected)];
      if (!nextOption.disabled) onChange(nextOption.value);
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
    }
    drag.current = null;
    setDragProgress(null);
  };

  const progress = dragProgress ?? selectedIndex;

  return (
    <div
      className={`direct-glass-segment ${dragProgress !== null ? "is-dragging" : ""} ${className}`}
      style={{ "--dg-count": options.length, "--dg-index": progress } as CSSProperties}
      role="group"
      aria-label={ariaLabel}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(event) => finish(event)}
      onPointerCancel={(event) => finish(event, true)}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : clamp(selectedIndex + (event.key === "ArrowLeft" ? -1 : 1));
        if (!options[nextIndex].disabled) onChange(options[nextIndex].value);
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
        window.requestAnimationFrame(() => buttons[nextIndex]?.focus());
      }}
    >
      <span className="direct-glass-lens" aria-hidden="true" />
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          className={option.value === value ? "active" : ""}
          aria-pressed={option.value === value}
          disabled={option.disabled}
          onClick={(event) => {
            if (suppressClick.current) {
              event.preventDefault();
              return;
            }
            if (option.disabled) return;
            onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
