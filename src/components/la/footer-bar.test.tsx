import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { FooterBar } from './footer-bar'

afterEach(cleanup)

const bar = (statusRow?: boolean) => {
  render(
    <FooterBar status="Publishing sends Amazon only." statusRow={statusRow}>
      <button type="button">Approve Amazon</button>
    </FooterBar>,
  )
  const status = screen.getByText('Publishing sends Amazon only.')
  return { status, root: status.closest('[data-slot="footer-bar"]') as HTMLElement }
}

describe('FooterBar', () => {
  it('keeps the status beside the buttons by default (Add, set-up)', () => {
    const { status, root } = bar()
    expect(status.className).toContain('flex-1')
    // On a phone three buttons go under the status and never squeeze it to one word a line.
    expect(status.className).toContain('basis-36')
    expect(status.className).not.toContain('basis-full')
    expect(root.hasAttribute('data-status-row')).toBe(false)
  })

  it('marks a bar with a long note, so the page and the toasts keep clear of it on a phone', () => {
    render(
      <FooterBar status="Nothing goes to Amazon until you approve." tallOnPhone>
        <button type="button">Save</button>
      </FooterBar>,
    )
    const root = screen.getByRole('button').closest('[data-slot="footer-bar"]')!
    expect(root.hasAttribute('data-tall-on-phone')).toBe(true)
    cleanup()
    expect(bar().root.hasAttribute('data-tall-on-phone')).toBe(false)
  })

  it('gives the status its own row above the buttons with statusRow (Review), and still announces it', () => {
    const { status, root } = bar(true)
    expect(status.className).toContain('basis-full')
    expect(status.getAttribute('aria-live')).toBe('polite')
    // The page keeps focused controls and toasts clear of the taller bar by this mark (index.css).
    expect(root.hasAttribute('data-status-row')).toBe(true)
    expect(status.compareDocumentPosition(screen.getByRole('button')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
