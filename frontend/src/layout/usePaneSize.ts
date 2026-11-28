// usePaneSize: a pane size the author set by dragging a divider
// (layout/Splitter.tsx), remembered in this browser's localStorage so it
// survives reloads. A per-browser convenience, nothing the backend needs.
//
// The value is a plain number; the caller decides the unit (pixels for the
// file list and the findings column, a fraction of the window for the PDF).
// Storage can be unavailable (private window, blocked site data); the size
// then simply starts from the default each time.
import { useCallback, useState } from 'react'

function readStored(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key)
    const value = raw === null ? NaN : Number(raw)
    return Number.isFinite(value) && value > 0 ? value : fallback
  } catch {
    return fallback
  }
}

/** Returns [size, setSize]; setSize also stores the new size. */
export function usePaneSize(key: string, fallback: number): [number, (size: number) => void] {
  const [size, setSizeState] = useState(() => readStored(key, fallback))
  const setSize = useCallback(
    (next: number) => {
      setSizeState(next)
      try {
        localStorage.setItem(key, String(Math.round(next * 1000) / 1000))
      } catch {
        // Not stored; the size still applies until the page is reloaded.
      }
    },
    [key],
  )
  return [size, setSize]
}
