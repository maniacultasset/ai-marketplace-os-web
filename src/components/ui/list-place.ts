/** A list's full height (`max-h-[min(16rem, …)]` on the list), and the gap it keeps from the edges and a pinned bar. */
const LIST_REM = 16
const GAP = 8

export interface ListPlace {
  /** Under the box when the list fits there, else the side with more room. */
  side: "top" | "bottom"
  /** The room the list leaves at each edge of the window: at the bottom, a pinned footer too. */
  collisionPadding: { top: number; right: number; bottom: number; left: number }
}

/** Bars pinned to the bottom. `data-pinned-bar` marks one that must not get the page padding of `footer-bar` (index.css). */
const BARS = "[data-slot=footer-bar], [data-slot=dialog-footer], [data-slot=alert-dialog-footer], [data-pinned-bar]"

/** Where a list that belongs to `box` may open: never over a pinned bar (`Select`, `SuggestInput`, `Popover`). */
export function placeFor(box: HTMLElement): ListPlace {
  const dialogOf = (el: Element) => el.closest("[role=dialog], [role=alertdialog]")
  const dialog = dialogOf(box)
  const rect = box.getBoundingClientRect()
  // A bar further down the page, or one the box itself sits below, takes no room here.
  const tops = [...document.querySelectorAll(BARS)]
    .filter((bar) => dialogOf(bar) === dialog)
    .map((bar) => bar.getBoundingClientRect().top)
    .filter((top) => top > rect.bottom)
  const floor = Math.min(window.innerHeight, ...tops)
  const below = floor - rect.bottom - GAP
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  return {
    side: below >= LIST_REM * rem || below >= rect.top - GAP ? "bottom" : "top",
    collisionPadding: { top: GAP, right: GAP, bottom: window.innerHeight - floor + GAP, left: GAP },
  }
}
