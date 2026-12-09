/** The Live screen's link to health shows only while Listing Health is on for the brand. */
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ on: false }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, 'data-testid': testId }: { children: ReactNode; 'data-testid'?: string }) => <a data-testid={testId}>{children}</a>,
}))
vi.mock('./api', () => ({ useListingHealthEnabled: () => s.on }))

const { HealthLink } = await import('./health-link')

afterEach(() => {
  cleanup()
  s.on = false
})

describe('HealthLink', () => {
  it('renders nothing while Listing Health is off', () => {
    render(<HealthLink listingId="l1" />)
    expect(screen.queryByTestId('open-health')).toBeNull()
  })

  it('links to the health page while it is on', () => {
    s.on = true
    render(<HealthLink listingId="l1" />)
    expect(screen.getByTestId('open-health').textContent).toContain('Listing health')
  })
})
