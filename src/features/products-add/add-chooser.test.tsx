import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))
const s = vi.hoisted(() => ({ amazon: true, paused: false }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => s.paused }))
vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () => ({ data: { live: { amazon: s.amazon ? { status: 'active' } : null, flipkart: null } }, error: null }),
}))

const { AddChooser } = await import('./add-chooser')

afterEach(() => {
  cleanup()
  navigate.mockReset()
  s.amazon = true
  s.paused = false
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
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('data-testid'))).toEqual(['route-photos', 'route-guided', 'route-bulk'])
    for (const gone of ['Catalog export', 'Product page URL', 'PIM or ERP']) expect(screen.queryByText(gone)).toBeNull()
    expect(screen.getByRole('radiogroup').textContent).not.toContain('Coming soon')
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['From photos', 'By hand', 'Upload a spreadsheet'])
  })

  it('"From photos" is chosen at first and opens the add form on its photos; "By hand" on the name', () => {
    view()
    fireEvent.click(screen.getByTestId('add-continue'))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/add/guided', search: { on: 'amazon', start: 'photos' } })
    fireEvent.click(screen.getByTestId('route-guided'))
    fireEvent.click(screen.getByTestId('add-continue'))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/add/guided', search: { on: 'amazon' } })
  })

  it('the photo way promises only what is true: the price and the label are the seller’s to give', () => {
    view()
    expect(screen.getByTestId('route-photos').textContent).toContain('Fewest questions. You add the price and what is on the label.')
    expect(screen.getByTestId('route-photos').textContent).not.toMatch(/reads|fabric/i)
  })

  it('a brand with nothing connected starts with Amazon ticked, so its first product gets a draft', () => {
    s.amazon = false
    view()
    expect(screen.getByRole('checkbox', { name: 'Amazon (not connected)' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('list-on-connect-later-amazon')).toBeTruthy()
    fireEvent.click(screen.getByTestId('add-continue'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/guided', search: { on: 'amazon', start: 'photos' } })
  })

  it('promises no draft now while AI drafting is paused', () => {
    s.amazon = false
    s.paused = true
    view()
    expect(screen.getByTestId('list-on-connect-later-amazon').textContent).toBe(
      'Amazon is ticked. AI is paused, so ask for the listing once it is back. You connect Amazon before it is sent.',
    )
    expect(screen.getByText('Nothing goes to a marketplace until a person approves. AI is paused, so you ask for the listing once it is back.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/draft now|writes the listing first/)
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

  it('folds the four roadmap marketplaces into one chip that opens to all of them', () => {
    view()
    const chip = screen.getByRole('button', { name: '4 more on the roadmap' })
    expect(chip.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('list-on-roadmap-myntra')).toBeNull()
    expect(screen.getByTestId('list-on-closed-flipkart')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Myntra|on the roadmap\./)
    fireEvent.click(chip)
    for (const id of ['myntra', 'ajio', 'meesho', 'nykaa']) expect(screen.getByTestId(`list-on-roadmap-${id}`).textContent).toContain('On the roadmap')
  })

  it('says the SKU rule under the chosen card only, and ties it to that choice', () => {
    view()
    const rule = () => document.getElementById(screen.getByRole('radio', { checked: true }).getAttribute('aria-describedby')!)!.textContent
    expect(rule()).toBe('Each product needs its own SKU. A SKU in use is refused.')
    fireEvent.click(screen.getByTestId('route-bulk'))
    expect(rule()).toBe('A row whose SKU you already have updates that product.')
    expect(screen.getAllByTestId('route-sku-rule')).toHaveLength(1)
  })

  it('arrow keys move both ways through the routes', () => {
    view()
    const group = screen.getByRole('radiogroup')
    fireEvent.keyDown(group, { key: 'ArrowLeft' })
    expect(screen.getByTestId('route-bulk').getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByTestId('route-photos').getAttribute('aria-checked')).toBe('true')
  })
})
