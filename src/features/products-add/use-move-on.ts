/**
 * The add form goes to its next screen by itself when the last question is answered: a short pause
 * first, so the filled line is seen and the person can stop it. It starts only from something the
 * person finished (a choice, a tap, a front photo, Enter or Tab in the last box), never from typing.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'

export const MOVE_ON_MS = 400

const TEXT_BOX = 'textarea, input:not([type=checkbox], [type=radio], [type=file], [type=hidden])'
/** What a person answers in: text boxes and lists, not the buttons between them. */
const QUESTIONS = `:is(${TEXT_BOX}, [role=combobox]):not(:disabled)`

/** Enter or Tab in the last box of the screen. A list that is open, or a word still being composed, keeps the key. */
export function finishesHere(e: KeyboardEvent<HTMLElement>): boolean {
  if (e.key !== 'Enter' && e.key !== 'Tab') return false
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.nativeEvent.isComposing || e.isDefaultPrevented()) return false
  const box = e.target as Element
  // The search box of an open list is drawn elsewhere on the page: it is not a box of this screen.
  if (!e.currentTarget.contains(box) || !box.matches(TEXT_BOX)) return false
  return [...e.currentTarget.querySelectorAll(QUESTIONS)].at(-1) === box
}

export function useMoveOn(go: () => void): { moving: boolean; start: () => void; stop: () => void } {
  const [moving, setMoving] = useState(false)
  const latest = useRef(go)
  useEffect(() => {
    latest.current = go
  })
  const start = useCallback(() => setMoving(true), [])
  const stop = useCallback(() => setMoving(false), [])

  useEffect(() => {
    if (!moving) return
    const done = setTimeout(() => {
      setMoving(false)
      latest.current()
    }, MOVE_ON_MS)
    const onFocus = (e: FocusEvent) => {
      if ((e.target as Element | null)?.matches?.(TEXT_BOX)) stop()
    }
    // After this event: the key or tap that started the pause is still on its way to the window.
    const listen = setTimeout(() => {
      window.addEventListener('keydown', stop, true)
      window.addEventListener('pointerdown', stop, true)
      window.addEventListener('focusin', onFocus, true)
    }, 0)
    return () => {
      clearTimeout(done)
      clearTimeout(listen)
      window.removeEventListener('keydown', stop, true)
      window.removeEventListener('pointerdown', stop, true)
      window.removeEventListener('focusin', onFocus, true)
    }
  }, [moving, stop])

  return { moving, start, stop }
}
