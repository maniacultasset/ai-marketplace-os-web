import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Requirements } from '@/features/products/needs'
import { emptyGuided, formAttrFields, isOwnField, moreDetailsText, type GuidedValues, type SectionId } from './guided-model'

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
let skuFree = false
const post = vi.fn((_path: string, _init?: { body?: { attributes?: unknown } }) => new Promise(() => {}))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    GET: (path: string) =>
      path === '/catalog/requirements' && requirements
        ? Promise.resolve({ data: requirements, response: new Response(null, { status: 200 }) })
        : path === '/skus/availability' && skuFree
          ? Promise.resolve({ data: { sku: 'L-1', available: true, is_variant: false, deleted: false }, response: new Response(null, { status: 200 }) })
          : new Promise(() => {}),
    POST: (path: string, init?: { body?: { attributes?: unknown } }) => post(path, init),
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
  skuFree = false
  post.mockClear()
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
    await userEvent.click(screen.getByRole('button', { name: /^Material and colour/ }))
    expect(line('fabric-details').textContent!.trim()).toBe('Fabric details, not needed for Lamps')
    expect(isOpen('fabric-details')).toBe(false)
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

describe('Guided form: a colour the marketplaces may not take', () => {
  const OWN_LIST = 'Marketplaces take one main colour from their own list. Kuinn will ask you if this one is not on it.'
  const typed = () => box('g-attr-color-other')

  it.each([
    ['tshirts', 'Sky Blue', 'For example Rust'],
    ['home_decor_lamps', 'Teal', 'For example Brass'],
  ])('%s: %s is no longer in the list, stays as typed, and the field says there is a list', (category, value, example) => {
    setup('fabric', { category, attrs: { color: value } })
    expect(typed()!.value).toBe(value)
    expect(typed()!.placeholder).toBe(example)
    expect(document.getElementById(typed()!.getAttribute('aria-describedby')!)!.textContent).toContain(OWN_LIST)
  })

  it('a listed colour keeps the plain hint', () => {
    setup('fabric', { category: 'tshirts', attrs: { color: 'Teal' } })
    expect(typed()).toBeNull()
    expect(document.body.textContent).toContain('The main colour, as customers see it.')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })

  it('other clothing takes any colour, so nothing is said about a list', () => {
    setup('fabric', { category: 'other_clothing', attrs: { color: 'Sky Blue' } })
    expect(typed()!.value).toBe('Sky Blue')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })
})

describe('Guided form: a fabric the marketplaces may not take', () => {
  const OWN_LIST = 'Marketplaces take one main fabric from their own list. Kuinn will ask you if this one is not on it.'
  const typed = () => box('g-attr-fabric_type-other')

  it.each(['Art Silk', 'Polyester Blend', 'Organza'])('%s is no longer in the list, stays as typed, and the field says there is a list', (fabric) => {
    setup('fabric', { category: 'tshirts', attrs: { fabric_type: fabric } })
    expect(typed()!.value).toBe(fabric)
    expect(typed()!.placeholder).toBe('For example Satin')
    expect(document.getElementById(typed()!.getAttribute('aria-describedby')!)!.textContent).toContain(OWN_LIST)
  })

  it('a listed fabric keeps the plain hint', () => {
    setup('fabric', { category: 'tshirts', attrs: { fabric_type: 'Rayon' } })
    expect(typed()).toBeNull()
    expect(document.body.textContent).toContain('The main fabric, like Cotton or Rayon.')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })

  it('other clothing takes any fabric, so nothing is said about a list', () => {
    setup('fabric', { category: 'other_clothing', attrs: { fabric_type: 'Art Silk' } })
    expect(typed()!.value).toBe('Art Silk')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })
})

describe('Guided form: a home product (lamps)', () => {
  const LAMP = 'home_decor_lamps'
  const lampNeeds = (levels: object = {}) =>
    req({ category: LAMP, amazon: ['color', 'product_dimensions'], levels: { amazon: { color: 'required', lamp_type: 'recommended', ...levels }, flipkart: {} } as Requirements['levels'] })

  it('shows its own fields and folds the fabric and care label facts, each on one closed line', async () => {
    requirements = lampNeeds()
    setup('fabric', { category: LAMP })
    await waitFor(() => expect(line('fabric-details').textContent!.trim()).toBe('Fabric details, not needed for Lamps'))
    expect(screen.getByRole('heading', { name: 'Material and colour', level: 2 })).toBeTruthy()
    for (const k of ['color', 'lamp_type', 'lamp_material', 'shade_material', 'light_source_type']) expect(box(`g-attr-${k}`)).toBeTruthy()
    expect(isOpen('fabric-details')).toBe(false)
    expect(screen.queryByTestId('more-details')).toBeNull()
    // Folded, not removed: every one of them is one click away.
    await userEvent.click(line('fabric-details'))
    for (const k of ['fabric_type', 'fit', 'neckline', 'sleeve_length', 'pattern']) expect(box(`g-attr-${k}`)).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Fibres' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /^Care and legal/ }))
    expect(line('care-details').textContent!.trim()).toBe('Care label details, not needed for Lamps')
    expect(isOpen('care-details')).toBe(false)
    await userEvent.click(line('care-details'))
    for (const k of ['wash_care', 'iron_care']) expect(box(`g-attr-${k}`)).toBeTruthy()
  })

  it('says "not needed" only once the category’s requirements are read', () => {
    setup('fabric', { category: LAMP })
    expect(line('fabric-details').textContent).toBe('Fabric details: Most lamps do not need them.')
  })

  it('opens by itself on a kept value, a composition row included', () => {
    setup('fabric', { category: LAMP, attrs: { fabric_type: 'Linen', iron_care: 'Do not iron' } })
    expect(isOpen('fabric-details')).toBe(true)
    cleanup()
    setup('care', { category: LAMP, attrs: { iron_care: 'Do not iron' } })
    expect(isOpen('care-details')).toBe(true)
    cleanup()
    setup('fabric', { category: LAMP, composition: [{ fibre: 'Cotton', percent: '100' }] })
    expect(isOpen('fabric-details')).toBe(true)
  })

  it('never folds a field the category’s requirements name', async () => {
    requirements = lampNeeds({ fabric_type: 'required', wash_care: 'recommended', pattern: 'optional' })
    setup('fabric', { category: LAMP })
    await waitFor(() => expect(box('g-attr-fabric_type')).toBeTruthy())
    expect(isOpen('fabric-details')).toBe(false)
    await userEvent.click(line('more-details'))
    expect(box('g-attr-pattern')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /^Care and legal/ }))
    expect(box('g-attr-wash_care')).toBeTruthy()
    expect(isOpen('care-details')).toBe(false)
  })

  it('a wrong value inside opens the fold and moves to the field', async () => {
    setup('identity', { title: 'Lamp', sku: 'L-1', category: LAMP, composition: [{ fibre: '', percent: '100' }] })
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(document.activeElement?.id).toBe('g-composition-0-fibre'))
    expect(isOpen('fabric-details')).toBe(true)
    expect(post).not.toHaveBeenCalled()
  })

  it('sends a typed Lamp type, and a value from the fold, with the product', async () => {
    skuFree = true
    setup('fabric', { title: 'Lamp', sku: 'L-1', category: LAMP, attrs: { fabric_type: 'Linen' } })
    await userEvent.type(box('g-attr-lamp_type')!, 'Table')
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(post.mock.calls.some(([path]) => path === '/products')).toBe(true))
    expect(post.mock.calls.find(([path]) => path === '/products')![1]!.body!.attributes).toEqual({ lamp_type: 'Table', fabric_type: 'Linen' })
  })

  it('leaves clothes as they were', () => {
    setup('fabric', { category: 'tshirts' })
    expect(screen.getByRole('heading', { name: 'Fabric and colour', level: 2 })).toBeTruthy()
    expect(screen.queryByTestId('fabric-details')).toBeNull()
    expect(box('g-attr-lamp_type')).toBeNull()
    expect(box('g-attr-fabric_type')).toBeTruthy()
  })
})

describe('Guided form: a detail Kuinn does not know', () => {
  const REFUSED = 'Kuinn does not know this detail. Choose one from the list or remove it.'

  async function refused() {
    skuFree = true
    post.mockImplementationOnce(() => {
      const error = { type: 'UNKNOWN_FACT_KEY', status: 422, message: 'x', correlation_id: 'r', details: [{ loc: ['body', 'attributes', 'handmade'], msg: 'x' }], error_report: null }
      return Promise.resolve({ error: { error }, response: new Response(null, { status: 422 }) })
    })
    setup('fabric', { title: 'Kurta', sku: 'L-1', category: 'tshirts', extra: [{ key: 'Handmade', value: 'Yes' }, { key: 'Occasion', value: 'Casual' }] })
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(box('g-extra-0-key')!.getAttribute('aria-invalid')).toBe('true'))
    expect(document.getElementById('g-extra-0-key-hint')!.textContent).toContain(REFUSED)
  }

  it('says what to do, until the detail is changed', async () => {
    await refused()
    await userEvent.type(box('g-extra-0-key')!, ' work')
    expect(box('g-extra-0-key')!.getAttribute('aria-invalid')).toBeNull()
    // The old words fade out; they are no longer an error to anyone.
    expect(document.getElementById('g-extra-0-key-hint')!.querySelector('[role=alert]')).toBeNull()
  })

  it('never moves to the next detail when its row is removed', async () => {
    await refused()
    await userEvent.click(screen.getByRole('button', { name: 'Remove detail 1' }))
    expect(box('g-extra-0-key')!.value).toBe('Occasion')
    expect(box('g-extra-0-key')!.getAttribute('aria-invalid')).toBeNull()
    // The old words fade out; they are no longer an error to anyone.
    expect(document.getElementById('g-extra-0-key-hint')!.querySelector('[role=alert]')).toBeNull()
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
    const fields = keys.filter((k) => !['fabric_type', 'color', 'style'].includes(k) && !isOwnField(k))
    expect(fields).toEqual(expect.arrayContaining(top))
    const r = req({ category: 'home_decor_lamps', amazon: ['product_dimensions'], levels: { amazon: { color: 'required' }, flipkart: {} } })
    // The same line before and after the marketplace needs load.
    for (const known of [null, r]) expect(moreDetailsText(fields, known, ['amazon'], 'home_decor_lamps')).toBe('4 optional. Most lamps do not need them.')
  })
})
