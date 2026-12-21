/** The health page's link to competitors shows only while competitors are on for the brand. */
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ on: false }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, 'data-testid': testId }: { children: ReactNode; 'data-testid'?: string }) => <a data-testid={testId}>{children}</a>,
}))
vi.mock('./api', () => ({ useCompetitorsEnabled: () => s.on }))

const { CompetitorsLink } = await import('./competitors-link')

afterEach(() => {
  cleanup()
  s.on = false
})

describe('CompetitorsLink', () => {
  it('renders nothing while competitors are off', () => {
    render(<CompetitorsLink listingId="l1" />)
    expect(screen.queryByTestId('open-competitors')).toBeNull()
  })

  it('links to the competitors page while they are on', () => {
    s.on = true
    render(<CompetitorsLink listingId="l1" />)
    expect(screen.getByTestId('open-competitors').textContent).toContain('Competitors')
  })
})
