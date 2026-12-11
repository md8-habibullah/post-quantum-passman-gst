import { useEffect, useRef, useState, type PointerEvent } from "react";
import { clamp } from "../../lib/panes";

/** A mouse must travel this far before anything moves, so a plain click does nothing. */
const MOUSE_SLOP = 4;
/** A finger must rest this long to take hold of the edge, and may not wander further than this while it does. */
const HOLD_MS = 300;
const TOUCH_SLOP = 10;
const STEP = 16;

interface Gesture {
  pointer: number;
  x: number;
  from: number;
  to: number;
  /** The edge is held: movement now resizes. */
  held: boolean;
  moved: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  /** While dragging. */
  onDrag: (width: number) => void;
  /** Let go: keep this width. `null` goes back to the usual one. */
  onSave: (width: number | null) => void;
  /** The drag was called off. */
  onCancel: () => void;
}

/**
 * The edge between two panes, in the gap after the one it resizes. Made to be hard to move by accident: a click does
 * nothing, a finger has to hold it first (a swipe passing over it is ignored), and Escape puts it back. Double click
 * restores the usual width. From the keyboard: the arrow keys, and Home for the usual width.
 */
export function PaneHandle({ label, value, min, max, onDrag, onSave, onCancel }: Props) {
  const gesture = useRef<Gesture | null>(null);
  const [held, setHeld] = useState(false);

  function finish(keep: boolean) {
    const g = gesture.current;
    if (!g) return;
    clearTimeout(g.timer);
    gesture.current = null;
    setHeld(false);
    document.body.classList.remove("resizing");
    if (!g.moved) return;
    if (keep) onSave(g.to);
    else onCancel();
  }
  // The listener and the unmount below must reach the latest `finish`.
  const end = useRef(finish);
  end.current = finish;

  useEffect(() => {
    if (!held) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end.current(false); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [held]);
  useEffect(() => () => end.current(false), []);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || gesture.current) return;
    // keeps the drag even when the pointer leaves the thin edge; it throws only if the pointer is already gone
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the drag still works while over the edge */ }
    const touch = e.pointerType === "touch";
    const g: Gesture = { pointer: e.pointerId, x: e.clientX, from: value, to: value, held: !touch, moved: false };
    if (touch) {
      g.timer = setTimeout(() => {
        g.held = true;
        setHeld(true);
        navigator.vibrate?.(12);
      }, HOLD_MS);
    }
    gesture.current = g;
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.pointer) return;
    const dx = e.clientX - g.x;
    if (!g.held) {
      // Moving before the hold is a swipe, not a grab.
      if (Math.abs(dx) > TOUCH_SLOP) finish(false);
      return;
    }
    if (!g.moved && Math.abs(dx) < MOUSE_SLOP) return;
    if (!g.moved) {
      g.moved = true;
      setHeld(true);
      document.body.classList.add("resizing");
    }
    g.to = clamp(g.from + dx, min, max);
    onDrag(g.to);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-pane-handle
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(false)}
      onDoubleClick={() => onSave(null)}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); onSave(clamp(value + (e.key === "ArrowLeft" ? -STEP : STEP), min, max)); }
        else if (e.key === "Home") { e.preventDefault(); onSave(null); }
      }}
      className="group/handle absolute inset-y-0 -right-2.5 z-20 flex w-2.5 cursor-col-resize touch-none items-center justify-center select-none pointer-coarse:-right-[17px] pointer-coarse:w-6"
    >
      <span
        aria-hidden
        className={`w-1 rounded-full transition-[height,opacity,background-color] ${held ? "h-24 bg-accent-ink opacity-100" : "h-12 bg-hairline-strong opacity-0 group-hover/handle:bg-accent-ink group-hover/handle:opacity-100 group-focus-visible/handle:bg-accent-ink group-focus-visible/handle:opacity-100 pointer-coarse:opacity-100"}`}
      />
    </div>
  );
}
