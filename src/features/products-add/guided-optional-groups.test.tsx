import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Requirements } from '@/features/products/needs'
import { emptyGuided, formAttrFields, moreDetailsText, type GuidedValues, type SectionId } from './guided-model'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth')>()),
  useSession: () => ({ tenantId: 't1', userId: 'u1' }),
  useMe: () => ({ data: undefined }),
}))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))
vi.mock('@/features/assist/flags', async (orig) => ({
  ...(await orig<object>()),
  useCategorySuggestEnabled: () => false,
  useLampsEnabled: () => ({ enabled: true, pending: false }),
}))
let requirements: Requirements | null = null
const post = vi.fn((_path: string) => new Promise(() => {}))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    GET: (path: string) =>
      path === '/catalog/requirements' && requirements
        ? Promise.resolve({ data: requirements, response: new Response(null, { status: 200 }) })
        : new Promise(() => {}),
    POST: (path: string) => post(path),
  },
}))

const { GuidedForm } = await import('./guided-form')

const req = (over: Partial<Requirements>): Requirements => ({ category: 'tshirts', amazon: [], flipkart: [], ...over }) as Requirements

function setup(startAt: SectionId, draft: Partial<GuidedValues> = {}) {
  localStorage.setItem('la.guided-draft.t1', JSON.stringify({ values: { ...emptyGuided(), ...draft }, savedAt: '2026-12-23T10:00:00Z' }))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <GuidedForm listOn={['amazon']} startAt={startAt} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}
const line = (id: string) => screen.getByTestId(id)
const isOpen = (id: string) => line(id).getAttribute('aria-expanded') === 'true'
const box = (id: string) => document.getElementById(id) as HTMLInputElement | null

beforeEach(() => {
  localStorage.clear()
  requirements = null
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

describe('Guided form: optional groups', () => {
  it('starts closed, with the reason on the line, and opens with the keyboard', async () => {
    setup('shipping')
    expect(line('product-size').textContent).toBe('Product size and weight (optional). Only some categories need it.')
    expect(isOpen('product-size')).toBe(false)
    expect(box('g-item-length')).toBeNull()
    // The packed box is needed, so it stays in view.
    expect(box('g-package-length')).toBeTruthy()
    line('product-size').focus()
    await userEvent.keyboard('{Enter}')
    expect(box('g-item-length')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: /^Fabric and colour/ }))
    expect(line('more-details').textContent).toBe('More details: 4 optional. Kuinn reads most from your photos.')
    expect(isOpen('more-details')).toBe(false)
    expect(box('g-attr-color')).toBeTruthy()
    await userEvent.click(line('more-details'))
    for (const k of ['fit', 'neckline', 'sleeve_length', 'pattern']) expect(box(`g-attr-${k}`)).toBeTruthy()
  })

  it('opens by itself on a kept value, and clearing that value does not close it', async () => {
    setup('fabric', { attrs: { fit: 'Slim' } })
    expect(isOpen('more-details')).toBe(true)
    await userEvent.clear(box('g-attr-fit')!)
    expect(box('g-attr-fit')!.value).toBe('')
    await userEvent.click(line('more-details'))
    expect(isOpen('more-details')).toBe(false)
  })

  it('opens when the category needs a field inside, and stops calling it optional', async () => {
    requirements = req({ category: 'home_decor_lamps', amazon: ['product_dimensions'] })
    setup('shipping', { category: 'home_decor_lamps' })
    await waitFor(() => expect(isOpen('product-size')).toBe(true))
    expect(line('product-size').textContent).toBe('Product size and weight: the size is needed for Amazon.')
    expect(document.querySelector('label[for="g-item-length"]')!.textContent).toContain('Needed for Amazon')
    await userEvent.click(screen.getByRole('button', { name: /^Fabric and colour/ }))
    expect(line('more-details').textContent).toBe('More details: 4 optional. Most lamps do not need them.')
  })

  it('a save with a wrong value inside opens the group first, then moves to the field', async () => {
    setup('shipping', { title: 'Kurta', sku: 'K-1', category: 'tshirts', item: { ...emptyGuided().item, weight: 'abc' } })
    // Closed by the seller, on the same section.
    await userEvent.click(line('product-size'))
    expect(box('g-item-weight')).toBeNull()
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(document.activeElement).toBe(box('g-item-weight')))
    expect(isOpen('product-size')).toBe(true)
    // An error is never folded away, and fixing it does not fold the group either.
    await userEvent.click(line('product-size'))
    expect(isOpen('product-size')).toBe(true)
    // The jump works from another section too.
    await userEvent.click(screen.getByRole('button', { name: /^Identity/ }))
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(document.activeElement).toBe(box('g-item-weight')))
    expect(post).not.toHaveBeenCalled()
    await userEvent.clear(box('g-item-weight')!)
    expect(isOpen('product-size')).toBe(true)
  })
})

describe('moreDetailsText', () => {
  const top = ['fit', 'neckline', 'sleeve_length', 'pattern']
  it('claims only what is true for the category and the chosen marketplaces', () => {
    const rec = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, 'recommended' as const]))
    const r = req({ levels: { amazon: rec(top), flipkart: rec(['fit']) } })
    expect(moreDetailsText(top, r, ['amazon'], 'tshirts')).toBe('4 optional. Amazon recommends them and Kuinn reads most from your photos.')
    expect(moreDetailsText(top, r, ['flipkart'], 'tshirts')).toBe('4 optional. Flipkart recommends some and Kuinn reads most from your photos.')
    expect(moreDetailsText(top, r, [], 'tshirts')).toBe('4 optional. Kuinn reads most from your photos.')
    expect(moreDetailsText(['fit', 'rise', 'leg_style', 'closure', 'waist_style', 'pattern'], null, ['amazon'], 'jeans')).toBe('6 optional. Kuinn reads some from your photos.')
    expect(moreDetailsText(top, req({ levels: { amazon: { fit: 'required' }, flipkart: {} } }), ['amazon', 'flipkart'], 'tshirts')).toBe(
      '1 needed for Amazon, 3 optional. Kuinn reads most from your photos.',
    )
  })

  it('promises no photo reading for lamps, whose photos are not read', () => {
    const keys = formAttrFields('home_decor_lamps', {}).filter((f) => f.section === 'fabric').map((f) => f.key)
    const fields = keys.filter((k) => !['fabric_type', 'color', 'style'].includes(k))
    expect(fields).toEqual(expect.arrayContaining(top))
    const r = req({ category: 'home_decor_lamps', amazon: ['product_dimensions'], levels: { amazon: { color: 'required' }, flipkart: {} } })
    // The same line before and after the marketplace needs load.
    for (const known of [null, r]) expect(moreDetailsText(fields, known, ['amazon'], 'home_decor_lamps')).toBe('4 optional. Most lamps do not need them.')
  })
})
