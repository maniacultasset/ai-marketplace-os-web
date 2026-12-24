/** Settings sub-nav: the Advanced group is closed from lg until it is opened or holds the current page. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SETTINGS_ITEMS } from './settings-items'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to?: string }) => <a href={to}>{children}</a>,
}))
const { SettingsNavItems } = await import('./settings-nav')

afterEach(cleanup)

const nav = (pathname: string) => (
  <TooltipProvider>
    <SettingsNavItems items={SETTINGS_ITEMS} pathname={pathname} />
  </TooltipProvider>
)
const button = () => screen.getByRole('button', { name: 'Advanced' })
// jsdom has no layout: `lg:hidden` is what closes the group, and only from lg.
const closed = () => screen.getByTestId('settings-advanced-items').classList.contains('lg:hidden')

describe('SettingsNavItems', () => {
  it('starts closed on an everyday page, and opens and closes by its button', () => {
    render(nav('/settings'))
    expect(button().getAttribute('aria-expanded')).toBe('false')
    expect(button().getAttribute('aria-controls')).toBe(screen.getByTestId('settings-advanced-items').id)
    expect(closed()).toBe(true)
    fireEvent.click(button())
    expect(button().getAttribute('aria-expanded')).toBe('true')
    expect(closed()).toBe(false)
    fireEvent.click(button())
    expect(closed()).toBe(true)
  })

  it('opens when the page is inside it, also after moving there by a link', () => {
    render(nav('/rules/check'))
    expect(closed()).toBe(false)
    cleanup()
    const moved = render(nav('/account'))
    expect(closed()).toBe(true)
    moved.rerender(nav('/rules'))
    expect(closed()).toBe(false)
  })

  it('holds the rare pages and the Soon rows; the everyday ones stay outside', () => {
    render(nav('/settings'))
    const group = within(screen.getByTestId('settings-advanced-items'))
    expect(group.getByRole('link', { name: 'Marketplace rules' }).getAttribute('href')).toBe('/rules')
    expect(group.getByText('Notifications').getAttribute('aria-disabled')).toBe('true')
    expect(group.getByText('Audit log').getAttribute('aria-disabled')).toBe('true')
    expect(group.queryByRole('link', { name: 'Legal details' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Approvals and auto-fix' }).getAttribute('href')).toBe('/settings')
  })
})
