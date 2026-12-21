/** The Live page's link to the profit check shows only while profit is on for the brand. */
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ on: false }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, 'data-testid': testId }: { children: ReactNode; 'data-testid'?: string }) => <a data-testid={testId}>{children}</a>,
}))
vi.mock('./api', () => ({ useProfitEnabled: () => s.on }))

const { ProfitLink } = await import('./profit-link')

afterEach(() => {
  cleanup()
  s.on = false
})

describe('ProfitLink', () => {
  it('renders nothing while profit is off', () => {
    render(<ProfitLink listingId="l1" />)
    expect(screen.queryByTestId('open-profit')).toBeNull()
  })

  it('links to the profit check while it is on', () => {
    s.on = true
    render(<ProfitLink listingId="l1" />)
    expect(screen.getByTestId('open-profit').textContent).toContain('Profit check')
  })
})
