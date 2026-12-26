/**
 * A press meant for the screen before. The bottom bar keeps its place from screen to screen, so a second tap
 * of a double press, or a tap on Next while the form goes on by itself, lands on the button of the new screen.
 * For a moment after a screen opens such a press does nothing. A key press always counts: focus is on the new
 * title then, so no key can hit a button by accident.
 */
import { useEffect, useRef, useState, type MouseEvent } from 'react'

/** How long, in ms. */
export const QUIET_MS = {
  /** After a press on Next: the second half of a double press. */
  pressed: 600,
  /** After the form went on by itself: the person may still be on the way to Next. */
  moved: 1000,
  /** On the last screen, however it opened: its button saves, and writing is paid. */
  last: 1500,
}

/**
 * `key` names what the bar shows now; `quiet` is read when it changes. The first one is never quiet.
 * `settled` is in the page too (`data-settled`), so a browser test can wait for it.
 */
export function useLatePress(key: string, quiet: () => number): { settled: boolean; late: (e: MouseEvent) => boolean } {
  const [settledKey, setSettledKey] = useState(key)
  const latest = useRef(quiet)
  useEffect(() => {
    latest.current = quiet
  })
  useEffect(() => {
    const t = setTimeout(() => setSettledKey(key), latest.current())
    return () => clearTimeout(t)
  }, [key])
  const settled = settledKey === key
  // `detail` counts the presses of a mouse, finger or pen; it is 0 for a key.
  return { settled, late: (e) => !settled && e.detail > 0 }
}
