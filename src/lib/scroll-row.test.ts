import { afterEach, describe, expect, it, vi } from 'vitest'
import { scrollRow } from './scroll-row'

/** A 200px row of 100px controls, laid out by hand: jsdom has no layout. */
function row(count: number, chosen: number) {
  const el = document.createElement('div')
  Object.defineProperties(el, { clientWidth: { value: 200 }, scrollWidth: { get: () => el.children.length * 100 } })
  el.getBoundingClientRect = () => ({ left: 0, right: 200, width: 200 }) as DOMRect
  for (let i = 0; i < count; i++) {
    const b = document.createElement('button')
    b.setAttribute('aria-checked', String(i === chosen))
    b.getBoundingClientRect = () => ({ left: i * 100 - el.scrollLeft, right: (i + 1) * 100 - el.scrollLeft, width: 100 }) as DOMRect
    el.append(b)
  }
  document.body.append(el)
  return el
}
const marks = (el: Element) => [el.hasAttribute('data-more-start'), el.hasAttribute('data-more-end')]

describe('scrollRow', () => {
  afterEach(() => document.body.replaceChildren())

  it('marks nothing when every control fits', () => {
    const el = row(2, 1)
    scrollRow(el)
    expect(marks(el)).toEqual([false, false])
    expect(el.scrollLeft).toBe(0)
  })

  it('marks only the side that has more, as it moves', () => {
    const el = row(5, 0)
    const stop = scrollRow(el)
    expect(marks(el)).toEqual([false, true])
    el.scrollLeft = 120
    el.dispatchEvent(new Event('scroll'))
    expect(marks(el)).toEqual([true, true])
    el.scrollLeft = 300
    el.dispatchEvent(new Event('scroll'))
    expect(marks(el)).toEqual([true, false])
    stop?.()
    el.scrollLeft = 0
    el.dispatchEvent(new Event('scroll'))
    expect(marks(el)).toEqual([true, false])
  })

  it('opens on the chosen control, and follows the choice', async () => {
    const el = row(5, 3)
    scrollRow(el)
    expect(el.scrollLeft).toBe(250)
    el.children[3]!.setAttribute('aria-checked', 'false')
    el.children[2]!.setAttribute('aria-checked', 'true')
    el.scrollLeft = 0
    await vi.waitFor(() => expect(el.scrollLeft).toBe(150))
  })
})
