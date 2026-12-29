import { useEffect, useRef, useState } from 'react'

/**
 * The first `first` of a list, the rest on request. The button goes away with its press: `refAt` goes on
 * the heading of each entry, and focus moves on to the first one it opened.
 */
export function useFold<T>(all: readonly T[], first: number) {
  const [open, setOpen] = useState(false)
  const next = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (open) next.current?.focus()
  }, [open])
  const shown = open ? all : all.slice(0, first)
  return { shown, rest: all.length - shown.length, show: () => setOpen(true), refAt: (i: number) => (i === first ? next : undefined) }
}
