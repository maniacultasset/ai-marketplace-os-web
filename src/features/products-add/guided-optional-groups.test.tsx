import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Requirements } from '@/features/products/needs'
import { forgetPage } from '@/test/forget-page'
import { signInAs } from '@/test/forget-page'
import { emptyGuided, formAttrFields, isOwnField, moreDetailsText, type GuidedValues } from './guided-model'
import type { StepId } from './guided-steps'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: 'idle' }),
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
const { QUIET_MS } = await import('./use-late-press')
// No person is this fast: guided-press.test.tsx has the real times.
Object.assign(QUIET_MS, { pressed: 0, moved: 0, last: 0 })

const req = (over: Partial<Requirements>): Requirements => ({ category: 'tshirts', amazon: [], flipkart: [], ...over }) as Requirements

function setup(step: StepId, draft: Partial<GuidedValues> = {}) {
  localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: { ...emptyGuided(), title: 'Kurta', sku: 'L-1', category: 'tshirts', ...draft }, savedAt: '2026-12-23T10:00:00Z' }))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <GuidedForm listOn={['amazon']} step={step} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}
const line = (id: string) => screen.getByTestId(id)
const isOpen = (id: string) => line(id).getAttribute('aria-expanded') === 'true'
const box = (id: string) => document.getElementById(id) as HTMLInputElement | null

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
  requirements = null
  skuFree = false
  post.mockClear()
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  // A save that a test leaves without its answer would go on into the next one.
  forgetPage()
})

describe('Guided form: closed lines', () => {
  it('start closed, say what is inside, and open with the keyboard', async () => {
    setup('pack')
    expect(line('product-size').textContent).toBe('The product’s own size and weight (optional)')
    // The packed box is needed, so it stays in view.
    expect(box('g-package-length')).toBeTruthy()
    line('product-size').focus()
    await userEvent.keyboard('{Enter}')
    expect(box('g-item-length')).toBeTruthy()
    cleanup()
    setup('look')
    expect(line('more-look').textContent).toBe('More about the look (optional)')
    expect(box('g-attr-color')).toBeTruthy()
    expect(box('g-attr-fit')).toBeTruthy()
    await userEvent.click(line('more-look'))
    for (const k of ['neckline', 'sleeve_length', 'pattern']) expect(box(`g-attr-${k}`)).toBeTruthy()
  })

  it('open by themselves on a kept value, and clearing that value does not close them', async () => {
    setup('look', { attrs: { neckline: 'Round' } })
    expect(isOpen('more-look')).toBe(true)
    await userEvent.clear(box('g-attr-neckline')!)
    expect(box('g-attr-neckline')!.value).toBe('')
    await userEvent.click(line('more-look'))
    expect(isOpen('more-look')).toBe(false)
  })

  it('open when the category needs a field inside, and stop calling it optional', async () => {
    requirements = req({ category: 'home_decor_lamps', amazon: ['product_dimensions'] })
    setup('pack', { category: 'home_decor_lamps' })
    await waitFor(() => expect(isOpen('product-size')).toBe(true))
    expect(line('product-size').textContent).toBe('The product’s own size and weight The size is needed for Amazon.')
  })

  it('a wrong value inside stops Next, opens the line, and moves to the field', async () => {
    setup('pack', { item: { ...emptyGuided().item, weight: 'abc' } })
    await userEvent.click(line('product-size'))
    expect(box('g-item-weight')).toBeNull()
    await userEvent.click(screen.getByTestId('guided-step'))
    await waitFor(() => expect(document.activeElement).toBe(box('g-item-weight')))
    // An error is never folded away, and fixing it does not fold the line either.
    await userEvent.click(line('product-size'))
    expect(isOpen('product-size')).toBe(true)
    await userEvent.clear(box('g-item-weight')!)
    expect(isOpen('product-size')).toBe(true)
  })

  it('the save goes to the screen of a wrong value, opens its line, and saves nothing', async () => {
    setup('check', { item: { ...emptyGuided().item, weight: 'abc' } })
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(document.activeElement).toBe(box('g-item-weight')))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('How is it packed?')
    expect(post).not.toHaveBeenCalled()
    // Fixed: back to the last screen.
    await userEvent.clear(box('g-item-weight')!)
    await userEvent.click(screen.getByTestId('guided-step'))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Check and finish')
  })
})

describe('Guided form: a colour the marketplaces may not take', () => {
  const OWN_LIST = 'Marketplaces take one main colour from their own list. Kuinn will ask you if this one is not on it.'
  const typed = () => box('g-attr-color-other')

  it.each([
    ['tshirts', 'Sky Blue', 'For example Rust'],
    ['home_decor_lamps', 'Teal', 'For example Brass'],
  ])('%s: %s is no longer in the list, stays as typed, and the field says there is a list', (category, value, example) => {
    setup('look', { category, attrs: { color: value } })
    expect(typed()!.value).toBe(value)
    expect(typed()!.placeholder).toBe(example)
    expect(document.getElementById(typed()!.getAttribute('aria-describedby')!)!.textContent).toContain(OWN_LIST)
  })

  it('a listed colour says nothing about a list', () => {
    setup('look', { category: 'tshirts', attrs: { color: 'Teal' } })
    expect(typed()).toBeNull()
    expect(box('g-attr-color')!.textContent).toContain('Teal')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })

  it('other clothing takes any colour, so nothing is said about a list', () => {
    setup('look', { category: 'other_clothing', attrs: { color: 'Sky Blue' } })
    expect(typed()!.value).toBe('Sky Blue')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })
})

describe('Guided form: a fabric the marketplaces may not take', () => {
  const OWN_LIST = 'Marketplaces take one main fabric from their own list. Kuinn will ask you if this one is not on it.'
  const typed = () => box('g-attr-fabric_type-other')

  it.each(['Art Silk', 'Polyester Blend', 'Organza'])('%s is no longer in the list, stays as typed, and the field says there is a list', (fabric) => {
    setup('label', { category: 'tshirts', attrs: { fabric_type: fabric } })
    expect(typed()!.value).toBe(fabric)
    expect(typed()!.placeholder).toBe('For example Satin')
    expect(document.getElementById(typed()!.getAttribute('aria-describedby')!)!.textContent).toContain(OWN_LIST)
  })

  it('a listed fabric says nothing about a list', () => {
    setup('label', { category: 'tshirts', attrs: { fabric_type: 'Rayon' } })
    expect(typed()).toBeNull()
    expect(box('g-attr-fabric_type')!.textContent).toContain('Rayon')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })

  it('other clothing takes any fabric, so nothing is said about a list', () => {
    setup('label', { category: 'other_clothing', attrs: { fabric_type: 'Art Silk' } })
    expect(typed()!.value).toBe('Art Silk')
    expect(document.body.textContent).not.toContain(OWN_LIST)
  })
})

describe('Guided form: a home product (lamps)', () => {
  const LAMP = 'home_decor_lamps'
  const lampNeeds = (levels: object = {}) =>
    req({ category: LAMP, amazon: ['color', 'product_dimensions'], levels: { amazon: { color: 'required', lamp_type: 'recommended', ...levels }, flipkart: {} } as Requirements['levels'] })

  it('asks for its own look, and keeps the fabric and care facts behind "More details"', async () => {
    requirements = lampNeeds()
    setup('look', { category: LAMP })
    for (const k of ['color', 'lamp_type', 'lamp_material', 'shade_material', 'light_source_type']) expect(box(`g-attr-${k}`)).toBeTruthy()
    await waitFor(() => expect(box('g-attr-fit')).toBeNull())
    expect(box('g-attr-neckline')).toBeNull()
    expect(screen.queryByTestId('more-look')).toBeNull()
    cleanup()
    setup('what', { category: LAMP })
    expect(isOpen('more-details')).toBe(false)
    await userEvent.click(line('more-details'))
    for (const k of ['fabric_type', 'wash_care', 'iron_care']) expect(box(`g-attr-${k}`)).toBeTruthy()
    expect(screen.getByRole('group', { name: /^Fibre/ })).toBeTruthy()
  })

  it('has no label screen', async () => {
    setup('price', { category: LAMP })
    await userEvent.click(screen.getByTestId('guided-step'))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Which sizes do you sell?')
  })

  it('opens "More details" by itself on a kept value, a composition row included', () => {
    for (const kept of [{ attrs: { iron_care: 'Do not iron' } }, { composition: [{ fibre: 'Cotton', percent: '100' }] }]) {
      setup('what', { category: LAMP, ...kept })
      expect(isOpen('more-details')).toBe(true)
      cleanup()
    }
  })

  it('never hides a field the category’s requirements name', async () => {
    requirements = lampNeeds({ wash_care: 'recommended', pattern: 'optional' })
    setup('look', { category: LAMP })
    await userEvent.click(await screen.findByTestId('more-look'))
    expect(box('g-attr-pattern')).toBeTruthy()
    expect(box('g-attr-neckline')).toBeNull()
  })

  it('a wrong value inside opens the line and moves to the field', async () => {
    setup('check', { category: LAMP, composition: [{ fibre: '', percent: '100' }] })
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(document.activeElement?.id).toBe('g-composition-0-fibre'))
    expect(isOpen('more-details')).toBe(true)
    expect(post).not.toHaveBeenCalled()
  })

  it('sends a typed Lamp type, and a value from the closed line, with the product', async () => {
    skuFree = true
    setup('look', { category: LAMP, attrs: { fabric_type: 'Linen' } })
    await userEvent.type(box('g-attr-lamp_type')!, 'Table')
    await userEvent.click(screen.getByTestId('guided-skip-rest'))
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(post.mock.calls.some(([path]) => path === '/products')).toBe(true))
    expect(post.mock.calls.find(([path]) => path === '/products')![1]!.body!.attributes).toEqual({ lamp_type: 'Table', fabric_type: 'Linen' })
  })

  it('leaves clothes as they were', () => {
    setup('look', { category: 'tshirts' })
    expect(box('g-attr-lamp_type')).toBeNull()
    cleanup()
    setup('label', { category: 'tshirts' })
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
    setup('check', { extra: [{ key: 'Handmade', value: 'Yes' }, { key: 'Occasion', value: 'Casual' }] })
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
