/**
 * Behaviour of a `scroll-row` (index.css): one line of controls that swipes sideways when it does not
 * fit. The utility hides the bar, so the row itself says there is more: `data-more-start` and
 * `data-more-end` are set only on a side that really has more, and that edge fades. The chosen
 * control is brought into view, with a part of its neighbour, when the row opens and when it changes.
 *
 *   <ul ref={scrollRow} className="scroll-row flex">…</ul>
 */
const CHOSEN = '[aria-checked="true"],[aria-selected="true"],[aria-pressed="true"],[aria-current],[data-status="active"]'
/** The width of the faded edge in index.css. */
const FADE = 24

export function scrollRow(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return
  let last: Element | null = null

  const mark = () => {
    const max = el.scrollWidth - el.clientWidth
    // Half pixels at a zoomed page are not "more".
    el.toggleAttribute('data-more-start', el.scrollLeft > 1)
    el.toggleAttribute('data-more-end', max - el.scrollLeft > 1)
  }
  const reveal = () => {
    const chosen = el.querySelector<HTMLElement>(CHOSEN)
    if (chosen && el.scrollWidth - el.clientWidth > 1) {
      const row = el.getBoundingClientRect()
      const own = chosen.getBoundingClientRect()
      // Only sideways: scrollIntoView would also move the page.
      if (own.left < row.left + FADE || own.right > row.right - FADE) {
        el.scrollLeft += own.left + own.width / 2 - (row.left + row.width / 2)
      }
    }
    last = chosen
    mark()
  }

  reveal()
  el.addEventListener('scroll', mark, { passive: true })
  // A count that loads later widens a control, not the row, so the controls are watched too.
  const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal)
  const watch = () => {
    size?.disconnect()
    size?.observe(el)
    for (const child of el.children) size?.observe(child)
  }
  watch()
  const change = new MutationObserver((records) => {
    if (records.some((r) => r.type === 'childList' && r.target === el)) watch()
    if (el.querySelector(CHOSEN) !== last) reveal()
    else mark()
  })
  change.observe(el, {
    subtree: true,
    childList: true,
    attributeFilter: ['aria-checked', 'aria-selected', 'aria-pressed', 'aria-current', 'data-status'],
  })
  return () => {
    el.removeEventListener('scroll', mark)
    size?.disconnect()
    change.disconnect()
  }
}
