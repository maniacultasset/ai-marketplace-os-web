import * as React from "react"
import { ChevronDownIcon, CheckIcon } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/** The list's full height (`max-h` below), and the gap it keeps from the edges and a pinned bar. */
const LIST_REM = 16
const GAP = 8

const words = (text: string) => text.trim().toLowerCase().replace(/_/g, " ")

/** While typing, the suggestions that hold the text; nothing once the text is the only one left. */
function matching(all: readonly string[], text: string) {
  const found = all.filter((s) => words(s).includes(words(text)))
  return found.length === 1 && found[0] === text.trim() ? [] : found
}

/** Under the box when the list fits there, else on the side with more room; never over a pinned footer. */
function placeFor(box: HTMLElement) {
  const within = box.closest("[role=dialog], [role=alertdialog]") ?? document
  const bar = within.querySelector("[data-slot=footer-bar], [data-slot=dialog-footer], [data-slot=alert-dialog-footer]")
  const barTop = bar?.getBoundingClientRect().top ?? window.innerHeight
  const rect = box.getBoundingClientRect()
  // A bar further down the page, or one the box itself sits below, takes no room here.
  const floor = barTop > rect.bottom ? Math.min(barTop, window.innerHeight) : window.innerHeight
  const below = floor - rect.bottom - GAP
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const side: "top" | "bottom" = below >= LIST_REM * rem || below >= rect.top - GAP ? "bottom" : "top"
  return { side, bottom: window.innerHeight - floor + GAP }
}

interface OpenList {
  text: string
  /** False when a click or an arrow key opened it: the whole list shows, so a value can be swapped. */
  typed: boolean
  place: ReturnType<typeof placeFor>
}

/**
 * A text box with suggestions. The value is whatever is in the box; a suggestion only fills it.
 * It takes the props of `Input` (so `register()` works too), and `className` styles the outer box.
 * The list opens on a click, a key or an arrow, never on focus alone. No suggestion is active until
 * an arrow key picks one, so Enter still submits the form.
 */
function SuggestInput({
  suggestions,
  className,
  ref,
  onChange,
  onClick,
  onKeyDown,
  onBlur,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "list" | "type"> & {
  suggestions: readonly string[]
}) {
  const listId = React.useId()
  const anchor = React.useRef<HTMLDivElement>(null)
  const input = React.useRef<HTMLInputElement>(null)
  React.useImperativeHandle(ref, () => input.current!, [])
  const [list, setList] = React.useState<OpenList | null>(null)
  const [active, setActive] = React.useState(-1)

  const all = [...new Set(suggestions)]
  const shown = !list ? [] : list.typed ? matching(all, list.text) : all
  const open = shown.length > 0
  const optionId = (i: number) => `${listId}-${i}`

  const activeId = open && active >= 0 ? optionId(active) : undefined
  React.useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" })
  }, [activeId])

  const show = (typed: boolean, start = -1) => {
    const box = input.current
    if (!box || box.readOnly || !all.length) return
    setList({ text: box.value, typed, place: open && list ? list.place : placeFor(box) })
    setActive(start)
  }
  const close = () => {
    setList(null)
    setActive(-1)
  }
  /** Fills the box as typing would: a real input event, so React and form libraries both hear it. */
  const pick = (value: string) => {
    const box = input.current
    if (!box) return
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(box, value)
    box.dispatchEvent(new Event("input", { bubbles: true }))
    box.focus()
    close()
  }

  const keyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e)
    if (e.defaultPrevented || e.nativeEvent.isComposing) return
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && all.length && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      const down = e.key === "ArrowDown"
      if (!open) show(false, e.altKey ? -1 : down ? 0 : all.length - 1)
      else if (down) setActive((active + 1) % shown.length)
      else setActive(active <= 0 ? shown.length - 1 : active - 1)
    } else if (e.key === "Enter") {
      const chosen = open ? shown[active] : undefined
      if (chosen === undefined) return close()
      e.preventDefault()
      pick(chosen)
    }
  }

  return (
    <Popover open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <PopoverAnchor asChild>
        <div ref={anchor} data-slot="suggest-input" className={cn("relative w-full min-w-0", className)}>
          <Input
            autoComplete="off"
            {...props}
            ref={input}
            className={all.length ? "pr-9 text-ellipsis" : undefined}
            {...(all.length
              ? {
                  role: "combobox",
                  "aria-autocomplete": "list" as const,
                  "aria-expanded": open,
                  "aria-controls": open ? listId : undefined,
                  "aria-activedescendant": activeId,
                }
              : undefined)}
            onChange={(e) => {
              onChange?.(e)
              show(true)
            }}
            onClick={(e) => {
              onClick?.(e)
              if (!open) show(false)
            }}
            onKeyDown={keyDown}
            onBlur={(e) => {
              onBlur?.(e)
              close()
            }}
          />
          {all.length ? (
            <ChevronDownIcon aria-hidden className="pointer-events-none absolute inset-y-0 right-2.5 my-auto size-4 text-muted-foreground" />
          ) : null}
        </div>
      </PopoverAnchor>
      {open && list ? (
        <PopoverContent
          id={listId}
          role="listbox"
          aria-label="Suggestions"
          align="start"
          side={list.place.side}
          collisionPadding={{ top: GAP, bottom: list.place.bottom }}
          // The box keeps the focus the whole time, and a press on it is not a press outside.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (anchor.current?.contains(e.target as Node)) e.preventDefault()
          }}
          onMouseDown={(e) => e.preventDefault()}
          // At least 8rem, so a list that has no room flips to the other side instead of shrinking away.
          className="block max-h-[min(16rem,max(8rem,var(--radix-popover-content-available-height,16rem)))] w-(--radix-popover-trigger-width) overflow-y-auto overscroll-contain p-1"
        >
          {shown.map((s, i) => (
            <div
              key={s}
              id={optionId(i)}
              role="option"
              data-slot="suggest-option"
              aria-selected={i === active}
              onClick={() => pick(s)}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm select-none hover:bg-hover aria-selected:bg-accent aria-selected:text-accent-foreground"
            >
              <span className="min-w-0 flex-1 break-words">{s}</span>
              {s === list.text.trim() ? <CheckIcon aria-hidden className="size-4 shrink-0" /> : null}
            </div>
          ))}
        </PopoverContent>
      ) : null}
    </Popover>
  )
}

export { SuggestInput }
