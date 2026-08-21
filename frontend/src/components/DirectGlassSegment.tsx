import { useRef, useState, type CSSProperties, type PointerEvent } from "react";

export type SegmentOption<T extends string> = { value: T; label: string; disabled?: boolean };

export function DirectGlassSegment<T extends string>({ value, options, onChange, ariaLabel, className = "" }: { value: T; options: readonly SegmentOption<T>[]; onChange: (value: T) => void; ariaLabel: string; className?: string }) {
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const [dragProgress, setDragProgress] = useState<number | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; startIndex: number; width: number; moved: boolean } | null>(null);
  const clamp = (value: number) => Math.min(options.length - 1, Math.max(0, value));
  const progress = dragProgress ?? selectedIndex;

  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (active.moved) { const next = options[Math.round(progress)]; if (!next.disabled) onChange(next.value); }
    drag.current = null; setDragProgress(null);
  };

  return <div className={`direct-glass-segment ${dragProgress !== null ? "is-dragging" : ""} ${className}`} style={{ "--dg-count": options.length, "--dg-index": progress } as CSSProperties} role="group" aria-label={ariaLabel}
    onPointerDown={(event) => { if (event.button === 0) drag.current = { pointerId: event.pointerId, startX: event.clientX, startIndex: selectedIndex, width: Math.max(1, event.currentTarget.getBoundingClientRect().width - 8), moved: false }; }}
    onPointerMove={(event) => { const active = drag.current; if (!active || active.pointerId !== event.pointerId) return; if (!active.moved && Math.abs(event.clientX - active.startX) < 8) return; active.moved = true; event.currentTarget.setPointerCapture(event.pointerId); setDragProgress(clamp(active.startIndex + (event.clientX - active.startX) / (active.width / options.length))); }}
    onPointerUp={finish} onPointerCancel={finish}>
    <span className="direct-glass-lens" aria-hidden="true" />
    {options.map((option) => <button type="button" key={option.value} className={option.value === value ? "active" : ""} aria-pressed={option.value === value} disabled={option.disabled} onClick={() => !option.disabled && onChange(option.value)}>{option.label}</button>)}
  </div>;
}
