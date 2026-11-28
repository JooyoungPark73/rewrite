// Splitter: a vertical divider between two panes that can be dragged
// sideways to resize them (App.tsx: file list | editor | findings | PDF).
//
// It looks like a 1px border line; the area that catches the mouse is a few
// pixels wider and overlaps the neighbouring panes slightly, so it is easy to
// grab. The divider itself does not know any widths: while dragging it reports
// the pointer's x position (`onDrag(clientX)`) and the parent turns that into
// a pane width.
//
// - Pointer capture keeps the drag going while the mouse passes over the
//   editor or the PDF, and the whole page shows the resize cursor and does not
//   select text meanwhile.
// - Double-click: `onReset()` (back to the default width).
// - Keyboard: focus it (Tab) and press Left / Right to move it by 16px
//   (`onStep(-16)` / `onStep(16)`).
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'

interface SplitterProps {
  /** Called with the pointer's clientX on every move while dragging. */
  onDrag: (clientX: number) => void
  /** Double-click: restore the default size. */
  onReset: () => void
  /** Arrow keys: move the divider by this many pixels (negative = left). */
  onStep: (deltaPx: number) => void
  /** Accessible name, e.g. "Resize the file list". */
  label: string
  /** Extra classes, e.g. `hidden lg:block` to show it on wide screens only. */
  className?: string
  testId?: string
}

const KEY_STEP_PX = 16

export default function Splitter({ onDrag, onReset, onStep, label, className = '', testId }: SplitterProps) {
  const [dragging, setDragging] = useState(false)

  // If the divider goes away mid-drag (its pane closed, the tab switched),
  // give the page its cursor and text selection back.
  useEffect(() => {
    if (!dragging) return
    return () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [dragging])

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return
    setDragging(false)
    e.currentTarget.releasePointerCapture(e.pointerId)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      onStep(e.key === 'ArrowLeft' ? -KEY_STEP_PX : KEY_STEP_PX)
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={`${label} (drag; double-click to reset)`}
      tabIndex={0}
      data-testid={testId}
      // 7px wide, pulled 3px into each neighbour; z-10 keeps it above them.
      className={`group relative z-10 -mx-[3px] w-[7px] shrink-0 cursor-col-resize touch-none outline-none ${className}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragging(true)
        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
      }}
      onPointerMove={(e) => {
        if (dragging) onDrag(e.clientX)
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    >
      {/* The visible line: grey, highlighted while hovered, focused or dragged. */}
      <div
        className={`mx-auto h-full transition-colors ${
          dragging ? 'w-0.5 bg-primary' : 'w-px bg-base-300 group-hover:w-0.5 group-hover:bg-primary/60 group-focus-visible:w-0.5 group-focus-visible:bg-primary'
        }`}
      />
    </div>
  )
}
