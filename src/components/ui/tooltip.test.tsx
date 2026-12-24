import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { StatusChip } from '@/components/la/status-chip'
import { UnavailableButton, UnavailableHint } from '@/components/la/unavailable'
import { TooltipProvider } from './tooltip'

// Radix measures the open tooltip; jsdom has no ResizeObserver.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterAll(() => {
  vi.unstubAllGlobals()
})
afterEach(cleanup)

/** A tap as iPhone Safari sends it: touch pointer events and a click, and no focus on the button. */
function tap(el: Element) {
  fireEvent.pointerDown(el, { pointerType: 'touch' })
  fireEvent.pointerUp(el, { pointerType: 'touch' })
  fireEvent.click(el)
}
const show = (ui: React.ReactNode) => render(<TooltipProvider>{ui}</TooltipProvider>)

describe('a reason opens on a tap', () => {
  it('a grey button shows why, stays open on a second tap, and closes on Escape', async () => {
    show(<UnavailableButton reason="AI is paused.">Write listings</UnavailableButton>)
    const button = screen.getByRole('button', { name: 'Write listings' })
    tap(button)
    expect(screen.getByRole('tooltip').textContent).toBe('AI is paused.')
    tap(button)
    expect(screen.getByRole('tooltip').textContent).toBe('AI is paused.')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('a grey piece of text and an icon-only chip do too', () => {
    show(
      <>
        <UnavailableHint reason="Not available yet.">Pickup</UnavailableHint>
        <StatusChip status="needs-you" iconOnly label="Warning" />
      </>,
    )
    tap(screen.getByText('Pickup'))
    expect(screen.getByRole('tooltip').textContent).toBe('Not available yet.')
    tap(screen.getByRole('img', { name: 'Warning' }))
    expect(screen.getAllByRole('tooltip').map((t) => t.textContent)).toContain('Warning')
  })

  it('a chip inside a link leaves the tap to the link', () => {
    const followed = vi.fn((e: React.MouseEvent) => {
      expect(e.defaultPrevented).toBe(false)
      e.preventDefault()
    })
    show(
      <a href="/x" onClick={followed}>
        Amazon <StatusChip status="live" iconOnly />
      </a>,
    )
    tap(within(screen.getByRole('link')).getByRole('img', { name: 'Live' }))
    expect(followed).toHaveBeenCalledTimes(1)
  })
})
