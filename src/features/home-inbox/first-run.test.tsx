import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SavedProducts } from './api'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, search, hash, children, ...rest }: { to: string; params?: { productId: string }; search?: Record<string, string>; hash?: string; children: ReactNode }) => (
    <a href={`${params ? to.replace('$productId', params.productId) : to}${search ? `?${new URLSearchParams(search).toString()}` : ''}${hash ? `#${hash}` : ''}`} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
}))

const s = vi.hoisted(() => ({ approver: 'alone' as string, manufacturer: null as unknown, amazon: true, flipkart: false, selfApproval: false, tone: 'Warm', saved: { kind: 'none' } as SavedProducts, cannot: [] as string[], paused: false }))
const ok = <T,>(data: T) => ({ data, isPending: false, isError: false })
vi.mock('@/lib/permissions', () => ({ useCan: () => (a: string) => !s.cannot.includes(a) }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => s.paused }))
vi.mock('@/features/brand/api', () => ({ useBrandProfile: () => ok({ data: { tone: s.tone, guidelines: [], glossary: {}, owner_self_approval: s.selfApproval } }) }))
vi.mock('@/features/products/api', () => ({ useBrandManufacturer: () => ok({ data: { default_manufacturer: s.manufacturer } }) }))
vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () =>
    ok({ live: { amazon: s.amazon ? { status: 'active' } : null, flipkart: s.flipkart ? { status: 'active' } : null } }),
}))
vi.mock('@/features/team-account/approver', () => ({ useApproverState: () => s.approver, OWNER_APPROVAL_HASH: 'owner-approval' }))
vi.mock('./api', () => ({ useSavedProducts: () => ok(s.saved) }))

const { FirstRun } = await import('./first-run')
const { savedProducts } = await vi.importActual<typeof import('./api')>('./api')

afterEach(() => {
  cleanup()
  navigate.mockReset()
})

const view = () =>
  render(
    <TooltipProvider>
      <FirstRun brand="Loomline" />
    </TooltipProvider>,
  )

describe('FirstRun', () => {
  it('opens the V1 guided form with the connected marketplaces, never the old /products/new', () => {
    view()
    fireEvent.click(screen.getByTestId('first-run-add'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/guided', search: { on: 'amazon' } })
  })

  it('with nothing connected it still carries Amazon, so the first product gets a draft', () => {
    s.amazon = false
    view()
    expect(screen.getByTestId('setup-marketplace').textContent).not.toContain('of 2')
    fireEvent.click(screen.getByTestId('first-run-add'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/guided', search: { on: 'amazon' } })
    s.amazon = true
  })

  it('"Photos and basics" is live and opens the guided form on its photos', () => {
    view()
    const photos = screen.getByTestId('route-photos')
    expect(photos.getAttribute('aria-disabled')).toBeNull()
    expect(photos.textContent).not.toContain('Coming soon')
    // It says only what is true: Kuinn never reads the price or the label from a photo.
    expect(photos.textContent).toContain('Start with photos. You add the price and what is on the label.')
    expect(photos.textContent).not.toMatch(/reads/i)
    fireEvent.click(photos)
    fireEvent.click(screen.getByTestId('first-run-add'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/guided', search: { on: 'amazon', start: 'photos' } })
  })

  it('the spreadsheet route opens /add/bulk, not the old /imports/new', () => {
    s.flipkart = true
    view()
    fireEvent.click(screen.getByTestId('route-bulk'))
    fireEvent.click(screen.getByTestId('first-run-add'))
    expect(navigate).toHaveBeenCalledWith({ to: '/add/bulk', search: { on: 'amazon,flipkart' } })
    s.flipkart = false
  })

  it('the checklist has a manufacturer step and a teammate-who-approves step, both from real reads', () => {
    view()
    expect(screen.getByTestId('setup-manufacturer').textContent).toContain('To do')
    expect(screen.getByRole('link', { name: 'Brand manufacturer' }).getAttribute('href')).toBe('/setup/manufacturer')
    expect(screen.getByRole('link', { name: 'Add a teammate who approves' }).getAttribute('href')).toBe('/team?invite=1')
    expect(screen.queryByTestId('setup-compliance')).toBeNull()
    expect(screen.getByText('A teammate approves, then it is sent')).toBeTruthy()
  })

  it('marks both done once the manufacturer is saved and someone else can approve', () => {
    s.manufacturer = { legal_name: 'Asha Textiles' }
    s.approver = 'ok'
    view()
    expect(screen.getByTestId('setup-manufacturer').textContent).toContain('Done')
    expect(screen.getByTestId('setup-approver').textContent).toContain('Done')
    expect(screen.getByTestId('setup-product').textContent).toContain('Next')
  })

  it('when only the team can’t be read, just the teammate row says Unknown', () => {
    s.manufacturer = null
    s.approver = 'unknown'
    view()
    expect(screen.getByTestId('setup-approver').textContent).toContain('Unknown')
    expect(screen.getByTestId('setup-brand').textContent).toContain('Done')
    expect(screen.getByTestId('setup-manufacturer').textContent).toContain('To do')
    expect(screen.getByTestId('setup-line').textContent).toBe('Some steps could not be checked.')
    s.approver = 'alone'
  })

  it('an owner alone with owner approval off is offered the setting, with Invite as a second way', () => {
    s.approver = 'owner_alone'
    view()
    const row = screen.getByTestId('setup-approver')
    expect(row.textContent).not.toContain('Add a teammate who approves')
    expect(screen.getByRole('link', { name: 'Choose who approves' }).getAttribute('href')).toBe('/settings#owner-approval')
    expect(screen.getByRole('link', { name: 'or invite a reviewer' }).getAttribute('href')).toBe('/team?invite=1')
    expect(row.textContent).not.toContain('Done')
    expect(screen.getByText('A teammate approves, then it is sent')).toBeTruthy()
    s.approver = 'alone'
  })

  it('with owner approval on, the step is done as "Choose who approves" and the copy says an owner may approve', () => {
    s.approver = 'ok'
    s.selfApproval = true
    view()
    const row = screen.getByTestId('setup-approver')
    expect(row.textContent).toContain('Choose who approves')
    expect(row.textContent).toContain('Done')
    expect(row.textContent).not.toContain('Add a teammate who approves')
    expect(screen.getByText('A person approves, then it is sent')).toBeTruthy()
    expect(screen.queryByText('A teammate approves, then it is sent')).toBeNull()
    const rule = screen.getByTestId('after-steps-rule').textContent
    expect(rule).toContain('an owner can approve their own listings')
    expect(rule).not.toContain('can’t approve it')
    s.approver = 'alone'
    s.selfApproval = false
  })
})

describe('FirstRun: one next step', () => {
  const primary = () => [...document.querySelectorAll('[data-variant="primary"]')]
  const header = () => document.querySelector('header')!.textContent
  afterEach(() => Object.assign(s, { approver: 'alone', manufacturer: null, amazon: true, tone: 'Warm', saved: { kind: 'none' }, cannot: [], paused: false }))

  it('no product yet: the header, the Next row and the one primary button all name the product', () => {
    Object.assign(s, { amazon: false, tone: '' })
    view()
    expect(header()).toContain('Add your first product. Kuinn writes the listing. The other steps are needed before it is sent.')
    expect(screen.getAllByText('Next')).toHaveLength(1)
    expect(screen.getByTestId('setup-product').textContent).toContain('Next')
    expect(primary().map((b) => b.textContent)).toEqual(['Start guided form'])
    // The brand profile is optional and is not one of the steps left.
    expect(screen.getByTestId('setup-brand').textContent).toBe('Brand profileOptional')
    expect(screen.getByRole('link', { name: 'Brand profile' }).getAttribute('href')).toBe('/setup/brand')
    expect(screen.getByTestId('setup-line').textContent).toBe('4 steps left')
    cleanup()
    s.paused = true
    view()
    expect(header()).toContain('Add your first product. Kuinn writes the listing once AI is back.')
  })

  it('a product with no draft: the one primary button opens that product, and adding another is second', () => {
    s.saved = { kind: 'one', productId: 'p1', needsCategory: false }
    view()
    expect(screen.getByTestId('draft-next').textContent).toContain('Your product is saved but has no listing yet.')
    const next = screen.getByRole('link', { name: 'Open your product and ask for the listing' })
    expect(next.getAttribute('href')).toBe('/products/p1')
    expect(primary()).toEqual([next])
    expect(document.body.textContent).not.toMatch(/first product\. |Fastest ways/)
    expect(screen.getByRole('heading', { name: 'Add another product' })).toBeTruthy()
    expect(screen.getByTestId('first-run-add').getAttribute('data-variant')).toBe('secondary')
    expect(screen.queryByText('Next')).toBeNull()
  })

  it('several products open Products; nobody is told to start a draft they cannot start', () => {
    Object.assign(s, { saved: { kind: 'many' }, manufacturer: { legal_name: 'Asha Textiles' }, approver: 'ok' })
    view()
    expect(screen.getByTestId('first-run-draft').getAttribute('href')).toBe('/products')
    expect(screen.getByTestId('first-run-draft').textContent).toBe('Open your products and ask for the listings')
    expect(header()).not.toContain('The other steps')
    cleanup()
    s.paused = true
    view()
    expect(screen.getByTestId('first-run-draft').textContent).toBe('Open your products')
    expect(screen.getByTestId('draft-next').textContent).toContain('AI is paused. Ask for the listing once it is back.')
    expect(header()).toContain('Ask for a listing once AI is back. Kuinn writes it.')
    cleanup()
    s.saved = { kind: 'one', productId: 'p1', needsCategory: false }
    view()
    expect(header()).toContain('Ask for the listing once AI is back. Kuinn writes it.')
    expect(screen.getByTestId('first-run-draft').textContent).toBe('Open your product')
    cleanup()
    s.cannot = ['listing:generate', 'product:import']
    view()
    expect(header()).toContain('An owner or operator asks for the listing once AI is back.')
    expect(screen.getByTestId('draft-next').textContent).toContain('An owner or operator can ask for the listing once it is back.')
    cleanup()
    Object.assign(s, { saved: { kind: 'many' }, paused: false, cannot: ['listing:generate', 'product:import'] })
    view()
    expect(header()).toContain('An owner or operator asks for a listing.')
    expect(screen.getByTestId('first-run-draft').textContent).toBe('Open your products')
    expect(screen.queryByTestId('first-run-add')).toBeNull()
  })

  it('a product saved without a category: the category is the next step, never a draft that cannot start', () => {
    s.saved = { kind: 'one', productId: 'p1', needsCategory: true }
    view()
    expect(header()).toContain('Choose a category first. Then Kuinn can write the listing.')
    expect(screen.getByTestId('draft-next').textContent).toContain('Your product is saved but has no category yet.')
    const next = screen.getByRole('link', { name: 'Open your product and choose its category' })
    expect(next.getAttribute('href')).toBe('/products/p1')
    expect(primary()).toEqual([next])
    expect(document.body.textContent).not.toMatch(/ask for the listing/i)
    cleanup()
    // Choosing a category needs no AI, so it stays the next step while drafting is paused.
    s.paused = true
    view()
    expect(header()).toContain('Choose a category first. Kuinn can write the listing once AI is back.')
    expect(screen.getByTestId('draft-next').textContent).toContain('AI is paused. You can still choose the category.')
    expect(screen.getByTestId('first-run-draft').textContent).toBe('Open your product and choose its category')
    cleanup()
    Object.assign(s, { paused: false, cannot: ['listing:generate', 'product:import'] })
    view()
    expect(header()).toContain('An owner or operator chooses a category first.')
    expect(screen.getByTestId('first-run-draft').textContent).toBe('Open your product')
  })
})

describe('savedProducts', () => {
  const row = (id: string, parent: string | null = null, category: string | null = 'tshirts') => ({ id, parent_product_id: parent, category })
  it('opens the one product itself, never one of its sizes; anything else opens Products', () => {
    expect(savedProducts([], false)).toEqual({ kind: 'none' })
    expect(savedProducts([row('m', 'a'), row('s', 'a'), row('a')], false)).toEqual({ kind: 'one', productId: 'a', needsCategory: false })
    // The product's own row decides, whatever its sizes carry.
    expect(savedProducts([row('m', 'a'), row('a', null, null)], false)).toEqual({ kind: 'one', productId: 'a', needsCategory: true })
    expect(savedProducts([row('a'), row('b')], false)).toEqual({ kind: 'many' })
    expect(savedProducts([row('a')], true)).toEqual({ kind: 'many' })
    expect(savedProducts([row('m', 'gone')], false)).toEqual({ kind: 'many' })
  })
})
