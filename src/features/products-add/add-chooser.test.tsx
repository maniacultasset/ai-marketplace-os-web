import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))
const s = vi.hoisted(() => ({ amazon: true }))
vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () => ({ data: { live: { amazon: s.amazon ? { status: 'active' } : null, flipkart: null } }, error: null }),
}))

const { AddChooser } = await import('./add-chooser')

afterEach(() => {
  cleanup()
  navigate.mockReset()
  s.amazon = true
})

const view = () =>
  render(
    <TooltipProvider>
      <AddChooser />
    </TooltipProvider>,
  )

describe('AddChooser', () => {
  it('shows only routes that work, with no Coming soon cards', () => {
    view()
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('data-testid'))).toEqual(['route-guided', 'route-bulk', 'route-photos'])
    for (const gone of ['Catalog export', 'Product page URL', 'PIM or ERP']) expect(screen.queryByText(gone)).toBeNull()
    expect(screen.getByRole('radiogroup').textContent).not.toContain('Coming soon')
  })

  it('"Photos and basics" opens the guided form on its photos', () => {
    view()
    fireEvent.click(screen.getByTestId('route-photos'))
    fireEvent.click(screen.getByTestId('add-continue'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/guided', search: { on: 'amazon', start: 'photos' } })
  })

  it('a brand with nothing connected starts with Amazon ticked, so its first product gets a draft', () => {
    s.amazon = false
    view()
    expect(screen.getByRole('checkbox', { name: 'Amazon (not connected)' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('list-on-connect-later-amazon')).toBeTruthy()
    fireEvent.click(screen.getByTestId('add-continue'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/guided', search: { on: 'amazon' } })
  })

  it('an untick is kept: the link says none, and the bar says no listing is written', () => {
    s.amazon = false
    view()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Amazon (not connected)' }))
    expect(screen.getByText('No marketplace ticked: the product is saved, no listing is written.')).toBeTruthy()
    fireEvent.click(screen.getByTestId('route-bulk'))
    fireEvent.click(screen.getByTestId('add-continue'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/bulk', search: { on: 'none' } })
  })

  it('arrow keys move both ways through the routes', () => {
    view()
    const group = screen.getByRole('radiogroup')
    fireEvent.keyDown(group, { key: 'ArrowLeft' })
    expect(screen.getByTestId('route-photos').getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByTestId('route-guided').getAttribute('aria-checked')).toBe('true')
  })
})
