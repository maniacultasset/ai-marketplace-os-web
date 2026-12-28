import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { readUnfinished, writeDraft } from './guided-draft'
import { emptySizeRow } from '@/features/products/intake-model'
import { forgetPage } from '@/test/forget-page'
import { signInAs } from '@/test/forget-page'
import { emptyGuided, type GuidedValues } from './guided-model'
import type { StepId } from './guided-steps'

/** Sizes tapped on the add form: the product first, then its sizes, then one listing, whatever breaks in between. */

const s = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, search, children, ...rest }: { to: string; params?: { productId: string }; search?: { product?: string }; children: ReactNode }) => (
    <a href={(params ? to.replace('$productId', params.productId) : to) + (search?.product ? `?product=${search.product}` : '')} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => s.navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))

type Init = { body?: unknown; params?: { header?: Record<string, string>; query?: Record<string, string>; path?: Record<string, string> } }
const get = vi.fn<(path: string, init?: Init) => Promise<unknown>>()
const post = vi.fn<(path: string, init: Init) => Promise<unknown>>()
vi.mock('@/api/client', async (orig) => ({ ...(await orig<object>()), api: { GET: (p: string, i?: Init) => get(p, i), POST: (p: string, i: Init) => post(p, i) } }))

const { GuidedForm } = await import('./guided-form')
const { WaitingSizes } = await import('./waiting-sizes')
const { QUIET_MS } = await import('./use-late-press')
// No person is this fast: guided-press.test.tsx has the real times.
Object.assign(QUIET_MS, { pressed: 0, moved: 0, last: 0 })

// cmdk (the category search) measures its list; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

/* ---------------------------------------------------------------- A small server */

interface Row {
  id: string
  sku: string
  title: string
  category: string | null
  created_at: string
  parent_product_id: string | null
  image_details: never[]
}
interface Upload {
  text: string
  status: 'queued' | 'succeeded' | 'partial' | 'failed'
  rows: { row_number: number; sku: string; status: 'imported' | 'failed'; product_id: string | null; errors: object[] }[]
}
let rows: Row[] = []
let listings: { marketplace: string; status: string; product_id: string }[] = []
let uploads: Upload[] = []
/** Answers by request key, as the server keeps them. */
let answers = new Map<string, { text: string; body: object }>()
/** The worker takes a job at once; off: jobs stay queued until `work()`. */
let working = true
/** Sizes this server refuses, with its own words. */
let refused: Record<string, string> = {}
/** What happened, in order. */
let story: string[] = []

const ok = (data: unknown, status = 200) => Promise.resolve({ data, error: undefined, response: new Response(null, { status }) })
const refuse = (status: number, type: string) => Promise.resolve({ data: undefined, error: { error: { type, status, message: type, details: [] } }, response: new Response(null, { status }) })
const lostAnswer = () => Promise.reject(new TypeError('Failed to fetch'))
const never = () => new Promise(() => {})
const row = (over: Partial<Row>): Row => ({ id: 'p1', sku: 'KS-1', title: 'Blue jeans', category: 'jeans', created_at: new Date().toISOString(), parent_product_id: null, image_details: [], ...over })

function work() {
  for (const u of uploads.filter((x) => x.status === 'queued')) {
    const [, style, ...children] = u.text.trimEnd().split('\r\n').map((l) => l.split(','))
    const parent = rows.find((r) => r.sku === style![0])!
    const line = (n: number, sku: string, why?: string) => ({ row_number: n, sku, status: why ? ('failed' as const) : ('imported' as const), product_id: null, errors: why ? [{ error_code: 'VARIATION_INVALID', message: why, severity: 'error' }] : [] })
    u.rows = [line(2, style![0]!)]
    children.forEach((c, i) => {
      const why = refused[c[5]!]
      u.rows.push(line(3 + i, c[0]!, why))
      if (!why && !rows.some((r) => r.sku === c[0])) rows.push(row({ id: `v-${c[5]}`, sku: c[0]!, parent_product_id: parent.id }))
    })
    u.status = u.rows.some((r) => r.status === 'failed') ? 'partial' : 'succeeded'
    story.push(`sizes added: ${children.map((c) => c[5]).filter((z) => !refused[z!]).join(' ')}`)
  }
}

async function takeFile(init: Init) {
  const key = init.params!.header!['Idempotency-Key']!
  const text = await ((init.body as FormData).get('file') as File).text()
  const had = answers.get(key)
  if (had) return had.text === text ? ok(had.body, 202) : refuse(409, 'IDEMPOTENCY_KEY_REUSED')
  const body = { import_id: `i${uploads.length}`, job_id: `${uploads.length}`, status: 'queued', poll_url: '/x' }
  uploads.push({ text, status: 'queued', rows: [] })
  answers.set(key, { text, body })
  story.push('sizes sent')
  if (working) work()
  return ok(body, 202)
}

const takeProduct = (init: Init, id = 'p1') => {
  const b = init.body as { sku: string; title: string; category?: string }
  if (rows.some((r) => r.sku === b.sku)) return refuse(409, 'SKU_CONFLICT')
  rows.push(row({ id, sku: b.sku, title: b.title, category: b.category ?? null }))
  story.push('product saved')
  return ok(rows.at(-1))
}
const takeListing = (init: Init) => {
  const b = init.body as { product_id: string; marketplace: string }
  listings.push({ marketplace: b.marketplace, status: 'generating', product_id: b.product_id })
  story.push('listing asked')
  return ok({ job_id: 'g1', listing_id: 'l1', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30, waiting_for_slot: false })
}

const sent = (path: string) => post.mock.calls.filter(([p]) => p === path).map(([, i]) => i)
const sizeKeys = () => sent('/products/bulk').map((i) => i.params!.header!['Idempotency-Key'])

const answer = (path: string, init: Init) => {
  if (path === '/products') return takeProduct(init)
  if (path === '/products/bulk') return takeFile(init)
  if (path === '/listings/generate') return takeListing(init)
  if (path === '/skus/availability-check') {
    const skus = (init.body as { skus: string[] }).skus
    const taken = rows.filter((r) => skus.includes(r.sku)).map((r) => ({ sku: r.sku, available: false, product_id: r.id, title: r.title, is_variant: !!r.parent_product_id, deleted: false }))
    return ok({ checked: skus.length, taken })
  }
  return never()
}

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
  s.navigate.mockReset()
  rows = []
  listings = []
  uploads = []
  answers = new Map()
  working = true
  refused = {}
  story = []
  get.mockReset().mockImplementation((path, init) => {
    const at = init?.params?.path ?? {}
    if (path === '/products') return ok({ data: rows, page: { has_more: false, next_cursor: null } })
    if (path === '/listings') return ok({ data: listings, page: { has_more: false, next_cursor: null } })
    if (path === '/skus/availability') return ok({ sku: init!.params!.query!.sku, available: true, product_id: null, title: null, is_variant: false, deleted: false })
    if (path === '/jobs/{job_id}') {
      const u = uploads[Number(at.job_id)]
      return u ? ok({ job_id: at.job_id, status: u.status }) : refuse(404, 'NOT_FOUND')
    }
    if (path === '/imports/{import_id}/rows') return ok({ data: uploads[Number(at.import_id!.slice(1))]!.rows, page: { has_more: false, next_cursor: null } })
    if (path === '/products/{product_id}') {
      const found = rows.find((r) => r.id === at.product_id)
      if (!found) return refuse(404, 'NOT_FOUND')
      return Promise.resolve({ data: JSON.stringify(found), error: undefined, response: new Response(null, { status: 200, headers: { ETag: '"1"' } }) })
    }
    return never()
  })
  post.mockReset().mockImplementation(answer)
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  forgetPage()
})

const JEANS: Partial<GuidedValues> = { title: 'Blue jeans', sku: 'KS-1', category: 'jeans' }
const keepDraft = (values: Partial<GuidedValues>) => writeDraft('t1', { values: { ...emptyGuided(), ...values }, photos: [], attempts: [], id: 'd1' })
const ticked = (...picked: string[]) => ({ picked, barcodes: {}, again: [] })
const open = (step?: StepId, listOn: ('amazon' | 'flipkart')[] = ['amazon']) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <GuidedForm listOn={listOn} step={step} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
/** The page goes away and comes back: nothing in memory is left. */
const reload = (step?: StepId) => {
  window.dispatchEvent(new Event('pagehide'))
  cleanup()
  forgetPage()
  return open(step)
}
const press = (id: string) => userEvent.click(screen.getByTestId(id))
const send = () => screen.getByTestId('guided-send') as HTMLButtonElement
const said = () => screen.getByTestId('saved-status').textContent
const size = (name: string) => within(screen.getByTestId('size-taps')).getByRole('button', { name })
const pressed = () => within(screen.getByTestId('size-taps')).getAllByRole('button', { pressed: true }).map((b) => b.textContent)
const title = () => screen.getByRole('heading', { level: 1 }).textContent
/** What the product's own page says about its sizes. */
const pageOf = (id: string) => {
  cleanup()
  const p = rows.find((r) => r.id === id)!
  render(<WaitingSizes product={{ ...p, archived_at: null }} variants={rows.filter((r) => r.parent_product_id === id)} listed={false} />)
  return screen.queryByTestId('waiting-sizes')?.textContent
}
const jeansSaved = (sizes = ticked('30', '32', '34', '36')) => {
  keepDraft({ ...JEANS, sizes })
  open('check')
}

/* ---------------------------------------------------------------- The screen */

describe('which sizes', () => {
  it('are tapped, not typed, and go out after the product and before the listing, once each (A04, F01)', async () => {
    keepDraft({ ...JEANS, attrs: { color: 'Blue', style: 'Cargo' } })
    open('sizes')
    expect(pressed()).toEqual(['One size'])
    for (const z of ['36', '30', '32', '34']) await userEvent.click(size(z))
    expect(pressed()).toEqual(['30', '32', '34', '36'])
    // Several answers, so the screen waits for Next.
    expect(title()).toBe('Which sizes do you sell?')
    await press('guided-step')
    await press('guided-step')
    await press('guided-step')
    expect(title()).toBe('Check and finish')
    expect(screen.getByTestId('check-rows').textContent).toContain('30, 32, 34, 36')
    expect(post.mock.calls.filter(([p]) => p !== '/skus/availability-check')).toHaveLength(0)
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: 30 32 34 36', 'listing asked'])
    expect(sent('/products')[0]!.body).toMatchObject({ attributes: { color: 'Blue', style: 'Cargo' } })
    expect(rows.filter((r) => r.parent_product_id === 'p1').map((r) => r.sku)).toEqual(['KS-1-30', 'KS-1-32', 'KS-1-34', 'KS-1-36'])
    expect(readUnfinished('t1')).toBeNull()
  })

  it('"One size" sends no file at all', async () => {
    jeansSaved(ticked())
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(story).toEqual(['product saved', 'listing asked'])
  })

  it('an own size is added in its box; one that cannot be used says so and Next stays (F03)', async () => {
    keepDraft(JEANS)
    open('sizes')
    await press('other-size')
    await userEvent.type(screen.getByRole('textbox', { name: 'Other size' }), '३२')
    await press('guided-step')
    expect(title()).toBe('Which sizes do you sell?')
    expect(screen.getByText(/“३२” can’t be used as a size/)).toBeTruthy()
    await userEvent.clear(screen.getByRole('textbox', { name: 'Other size' }))
    // Typed and not added: Next takes it along, it is never dropped.
    await userEvent.type(screen.getByRole('textbox', { name: 'Other size' }), '46')
    await press('guided-step')
    expect(title()).toBe('How is it packed?')
    await press('guided-back')
    expect(pressed()).toEqual(['46'])
  })

  it('an unknown type of clothing gets letter sizes; a lamp has no sizes (F15)', () => {
    keepDraft({ ...JEANS, category: 'other_clothing', productType: 'poncho' })
    open('sizes')
    expect(size('XL')).toBeTruthy()
    cleanup()
    keepDraft({ ...JEANS, category: 'home_decor_lamps', sizes: ticked('M') })
    open('sizes')
    expect(screen.queryByTestId('size-taps')).toBeNull()
  })

  it('a lamp never sends sizes ticked for another type', async () => {
    keepDraft({ ...JEANS, category: 'home_decor_lamps', sizes: ticked('M') })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(sent('/products')).toHaveLength(1))
    await waitFor(() => expect(send().disabled).toBe(false))
    expect(sent('/products/bulk')).toHaveLength(0)
  })

  it('one barcode box per size, and the first barcode asks for its size (F05)', async () => {
    keepDraft({ ...JEANS, barcode: { ...emptyGuided().barcode, value: '4006381333931' }, sizes: ticked('30', '32') })
    open('sizes')
    await press('guided-step')
    expect(title()).toBe('Which sizes do you sell?')
    await userEvent.click(within(screen.getByTestId('barcode-for')).getByRole('button', { name: '32' }))
    expect((screen.getByRole('textbox', { name: 'Barcode for 32' }) as HTMLInputElement).value).toBe('4006381333931')
    expect((screen.getByRole('textbox', { name: 'Barcode for 30' }) as HTMLInputElement).value).toBe('')
    await press('guided-step')
    expect(title()).toBe('How is it packed?')
  })

  it('an extra detail called size is removed there, before the save (F13)', async () => {
    keepDraft({ ...JEANS, extra: [{ key: 'Size', value: '32' }], sizes: ticked('30', '32') })
    open('check')
    await userEvent.click(send())
    expect(title()).toBe('Which sizes do you sell?')
    expect(sent('/products')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Remove that detail' }))
    await press('guided-step')
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(sent('/products')[0]!.body).toMatchObject({ attributes: {} })
  })

  it('a size whose SKU another product has is named, and nothing is saved (F06)', async () => {
    rows = [row({ id: 'p9', sku: 'KS-1-32', title: 'Old jeans' })]
    jeansSaved(ticked('30', '32'))
    await userEvent.click(send())
    expect(await screen.findByText(/Size 32: the SKU KS-1-32 is already used by “Old jeans”/)).toBeTruthy()
    expect(title()).toBe('Which sizes do you sell?')
    expect(sent('/products')).toHaveLength(0)
  })

  it('a used size SKU does not hold up a type without sizes', async () => {
    const answerGet = get.getMockImplementation()!
    const type = (category: string, label: string, group: string) => ({ category, label, group, enabled: true, availability: 'available', marketplaces: [] })
    get.mockImplementation((path, init) => (path === '/catalog/categories' ? ok({ suggest_enabled: false, items: [type('jeans', 'Jeans', 'bottomwear'), type('home_decor_lamps', 'Lamps', 'home')] }) : answerGet(path, init)))
    rows = [row({ id: 'p9', sku: 'KS-1-32', title: 'Old jeans' })]
    jeansSaved(ticked('30', '32'))
    await userEvent.click(send())
    await screen.findByText(/Size 32: the SKU KS-1-32 is already used/)
    await press('guided-back')
    await userEvent.click(screen.getByRole('button', { name: 'Change Type' }))
    await press('g-category-trigger')
    await userEvent.click(await screen.findByRole('option', { name: /lamps/i }))
    await press('guided-step')
    expect(title()).toBe('Check and finish')
  })

  it('a draft of the form before with a size chart: its sizes are ticked, listed and saved', async () => {
    const chart = { ...emptyGuided().sizeChart, rows: ['30', '32'].map((size) => ({ ...emptySizeRow(size), waist: size })) }
    const { sizes: _, ...before } = { ...emptyGuided(), ...JEANS, sizeChart: chart }
    localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: before, savedAt: '2026-12-24T10:00:00Z' }))
    open('check')
    expect(screen.getByTestId('check-rows').textContent).toContain('30, 32')
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: 30 32', 'listing asked'])
  })

  it('sizes put in the size chart are ticked; an unticked one stays so', async () => {
    keepDraft(JEANS)
    open('sizes')
    await press('size-chart')
    const chart = within(document.getElementById('g-size-chart') ?? screen.getByTestId('guided-fields'))
    await userEvent.click(chart.getAllByRole('button', { name: '32' }).at(-1)!)
    expect(pressed()).toEqual(['32'])
    await userEvent.click(size('32'))
    await userEvent.type(screen.getByRole('textbox', { name: 'Waist, size 32' }), '32')
    await userEvent.click(screen.getByRole('textbox', { name: 'Size 1' }))
    await userEvent.tab()
    expect(pressed()).toEqual(['One size'])
  })
})

/* ---------------------------------------------------------------- When it breaks */

describe('nothing is lost, doubled or paid twice', () => {
  it('two presses in one moment send one of each (I03)', async () => {
    jeansSaved()
    act(() => {
      send().click()
      send().click()
    })
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect([sent('/products').length, sent('/products/bulk').length, sent('/listings/generate').length]).toEqual([1, 1, 1])
  })

  it('a reload after the product and before the sizes: the product is known, the sizes are named, nothing goes by itself (B12)', async () => {
    post.mockImplementation((path, init) => (path === '/products/bulk' ? never() : answer(path, init)))
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(sent('/products/bulk')).toHaveLength(1))
    post.mockImplementation(answer)
    reload()
    await waitFor(() => expect(said()).toContain('4 sizes are not added yet: 30, 32, 34 and 36.'))
    expect(said()).toContain('Blue jeans')
    expect(title()).toBe('Your product is saved')
    expect(sent('/products/bulk')).toHaveLength(1)
    expect(sent('/listings/generate')).toHaveLength(0)
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: 30 32 34 36', 'listing asked'])
    expect(new Set(sizeKeys()).size).toBe(1)
  })

  it('the answer to the sizes is lost: the same file goes out under the same key, and there are no doubles (F14)', async () => {
    post.mockImplementation((path, init) => (path === '/products/bulk' ? takeFile(init).then(lostAnswer) : answer(path, init)))
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('4 sizes are not added yet'))
    // The listing never goes before the sizes are settled.
    expect(sent('/listings/generate')).toHaveLength(0)
    post.mockImplementation(answer)
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(uploads).toHaveLength(1)
    expect(new Set(sizeKeys()).size).toBe(1)
    expect(rows.filter((r) => r.parent_product_id)).toHaveLength(4)
    expect(sent('/listings/generate')).toHaveLength(1)
  })

  it('a reload while the sizes are being saved finds the same job; the listing still waits for a press (F16)', async () => {
    working = false
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(readUnfinished('t1')?.sizes?.job).toEqual({ importId: 'i0', jobId: '0' }))
    reload()
    work()
    await waitFor(() => expect(said()).toContain('Writing did not start for Amazon.'), { timeout: 4000 })
    expect(said()).not.toContain('not added')
    expect(sent('/products/bulk')).toHaveLength(1)
    expect(sent('/listings/generate')).toHaveLength(0)
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect([sent('/products').length, sent('/products/bulk').length, sent('/listings/generate').length]).toEqual([1, 1, 1])
  })

  it('refused sizes are named with the reason, the same after a reload; Try again sends only those (F07)', async () => {
    refused = { '34': 'the size is refused', '36': 'the size is refused' }
    jeansSaved()
    await userEvent.click(send())
    const line = '2 sizes are not added yet: 34 and 36. The size is refused.'
    await waitFor(() => expect(said()).toContain(line))
    expect(sent('/listings/generate')).toHaveLength(0)
    reload()
    await waitFor(() => expect(said()).toContain(line))
    refused = {}
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(uploads[1]!.text).not.toContain('KS-1-30')
    // Another file, so another key.
    expect(new Set(sizeKeys()).size).toBe(2)
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: 30 32', 'sizes sent', 'sizes added: 34 36', 'listing asked'])
  })

  it('"Write anyway" asks for the listing once, and the sizes are never sent after it (F10)', async () => {
    refused = { '36': 'the size is refused' }
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('1 size is not added yet: 36.'))
    await userEvent.click(screen.getByRole('button', { name: 'Write anyway' }))
    await waitFor(() => expect(sent('/listings/generate')).toHaveLength(1))
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(said()).toContain('Size 36 was left out.')
    reload()
    await waitFor(() => expect(said()).toContain('Size 36 was left out.'))
    expect(screen.queryByRole('button', { name: 'Write anyway' })).toBeNull()
    expect(sent('/products/bulk')).toHaveLength(1)
    await userEvent.click(send())
    expect(readUnfinished('t1')).toBeNull()
  })

  it('a listing asked for on the product page meanwhile closes the sizes here too (F10)', async () => {
    refused = { '36': 'the size is refused' }
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('1 size is not added yet: 36.'))
    listings = [{ marketplace: 'amazon', status: 'generating', product_id: 'p1' }]
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('Size 36 was left out.'))
    expect(sent('/products/bulk')).toHaveLength(1)
  })

  it('two uploads already running: the product is safe and the sizes wait for a press (F08)', async () => {
    post.mockImplementation((path, init) => (path === '/products/bulk' ? refuse(429, 'RATE_LIMITED') : answer(path, init)))
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('Kuinn is busy with other uploads. Try again in a minute.'))
    reload()
    await waitFor(() => expect(said()).toContain('Kuinn is busy with other uploads.'))
    post.mockImplementation(answer)
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(uploads).toHaveLength(1)
  })

  it('the session ended between the product and its sizes: back after signing in, no one is told to sign in again', async () => {
    post.mockImplementation((path, init) => (path === '/products/bulk' ? refuse(401, 'UNAUTHENTICATED') : answer(path, init)))
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(readUnfinished('t1')?.sizes?.reason).toBeTruthy())
    reload()
    await waitFor(() => expect(said()).toContain('4 sizes are not added yet: 30, 32, 34 and 36. Your session ended.'))
    expect(said()).not.toMatch(/sign in/i)
    expect(sent('/listings/generate')).toHaveLength(0)
  })

  it('after the save the ticks and barcodes are locked, on their own screen too (B15)', async () => {
    refused = { '36': 'That size is not possible.' }
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('36'))
    reload('sizes')
    const tap = await screen.findByRole('button', { name: '30' })
    expect(tap.closest('fieldset')!.disabled).toBe(true)
    await userEvent.click(tap)
    expect(pressed()).toEqual(['30', '32', '34', '36'])
  })

  it('a job that does not end lets the person go; the listing waits, and nothing is sent twice (F08)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      working = false
      jeansSaved()
      fireEvent.click(send())
      await waitFor(() => expect(readUnfinished('t1')?.sizes?.job).toBeTruthy())
      await act(() => vi.advanceTimersByTimeAsync(70_000))
      expect(said()).toContain('4 sizes are still being added: 30, 32, 34 and 36. You can close this page and come back.')
      expect(said()).toContain('Kuinn writes once the sizes are added.')
      // A listing now would shut the sizes out.
      expect(screen.queryByTestId('write-anyway')).toBeNull()
      expect(sent('/listings/generate')).toHaveLength(0)
      work()
      fireEvent.click(send())
      await act(() => vi.advanceTimersByTimeAsync(3_000))
      expect(send().textContent).toBe('See it')
      expect([sent('/products/bulk').length, sent('/listings/generate').length]).toEqual([1, 1])
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['the file is sent', '/products/bulk', '4 sizes are not added yet: 30, 32, 34 and 36. The connection dropped.'],
    ['their job is read', '/jobs/{job_id}', '4 sizes are still being added'],
    ['what became of them is read', '/imports/{import_id}/rows', '4 sizes are still being added'],
  ])('no answer when %s: the person can go on, and nothing is sent twice', async (_when, silent, line) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const answerGet = get.getMockImplementation()!
      post.mockImplementation((path, init) => (path === silent ? takeFile(init).then(never) : answer(path, init)))
      get.mockImplementation((path, init) => (path === silent ? never() : answerGet(path, init)))
      jeansSaved()
      fireEvent.click(send())
      await waitFor(() => expect(uploads).toHaveLength(1))
      await act(() => vi.advanceTimersByTimeAsync(95_000))
      expect(said()).toContain(line)
      expect(send().disabled).toBe(false)
      expect(sent('/listings/generate')).toHaveLength(0)
      get.mockImplementation(answerGet)
      post.mockImplementation(answer)
      fireEvent.click(send())
      await act(() => vi.advanceTimersByTimeAsync(3_000))
      expect(send().textContent).toBe('See it')
      expect([uploads.length, new Set(sizeKeys()).size, sent('/listings/generate').length]).toEqual([1, 1, 1])
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaving the page while the sizes are saved asks for no listing behind the person’s back', async () => {
    working = false
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(readUnfinished('t1')?.sizes?.job).toBeTruthy())
    cleanup()
    work()
    await new Promise((r) => setTimeout(r, 1500))
    expect(sent('/listings/generate')).toHaveLength(0)
    expect(readUnfinished('t1')?.writes).toHaveLength(1)
  })

  it('left while the sizes are added and opened again: it waits for them here, then the listing is asked for', async () => {
    working = false
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(screen.getByTestId('guided-status').textContent).toBe('Saved. Adding 4 sizes…'))
    cleanup()
    open()
    expect(screen.getByTestId('guided-status').textContent).toBe('Saved. Adding 4 sizes…')
    expect(document.body.textContent).not.toMatch(/not added|did not start/)
    work()
    await waitFor(() => expect(title()).toBe('Kuinn is writing your listing'), { timeout: 4000 })
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: 30 32 34 36', 'listing asked'])
    expect(readUnfinished('t1')).toBeNull()
  })

  it('two marketplaces: one press, one file, one listing for each', async () => {
    keepDraft({ ...JEANS, sizes: ticked('30', '32') })
    open('check', ['amazon', 'flipkart'])
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: 30 32', 'listing asked', 'listing asked'])
    expect(listings.map((l) => l.marketplace)).toEqual(['amazon', 'flipkart'])
  })

  it('no type yet: the product is saved and the sizes wait for one (F04)', async () => {
    keepDraft({ ...JEANS, category: '', notListed: true, sizes: ticked('S', 'M') })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('2 sizes wait for a type: S and M.'))
    expect(sent('/products/bulk')).toHaveLength(0)
    await userEvent.click(send())
    // Left on purpose for the product page, and still here afterwards.
    expect(s.navigate).toHaveBeenCalledWith({ to: '/products/$productId', params: { productId: 'p1' } })
    rows[0]!.category = 'tshirts'
    reload()
    await waitFor(() => expect(said()).toContain('2 sizes are not added yet: S and M.'))
    await userEvent.click(send())
    await waitFor(() => expect(uploads).toHaveLength(1))
    expect(uploads[0]!.text).toContain('KS-1-S,KS-1,Blue jeans,tshirts,,S')
    // Not asked for, so not written and not paid.
    expect(sent('/listings/generate')).toHaveLength(0)
  })

  it('"Add another" keeps the sizes that wait: the product’s own page names them, and the next product has its own', async () => {
    keepDraft({ ...JEANS, category: '', notListed: true, sizes: ticked('S', 'M') })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('2 sizes wait for a type: S and M.'))
    await press('start-new-product')
    expect(screen.queryByTestId('saved-status')).toBeNull()
    expect(pageOf('p1')).toContain('2 sizes wait for a category: S and M')
    // The next product, whose sizes are refused, changes nothing in it. Nor is the first one opened again.
    cleanup()
    refused = { '36': 'the size is refused' }
    keepDraft({ ...JEANS, sku: 'KS-2', title: 'Black jeans', sizes: ticked('34', '36') })
    post.mockImplementation((path, init) => (path === '/products' ? takeProduct(init, 'p2') : answer(path, init)))
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('1 size is not added yet: 36.'))
    rows[0]!.category = 'tshirts'
    expect(pageOf('p2')).toContain('1 size is not added yet: 36')
    expect(screen.getByRole('link', { name: 'Add the size' }).getAttribute('href')).toBe('/add/guided')
    expect(pageOf('p1')).toContain('2 sizes are not added yet: S and M')
    // The form goes on with the second one, so these are added on the page for sizes.
    expect(screen.getByRole('link', { name: 'Add the sizes' }).getAttribute('href')).toBe('/add/variants?product=p1')
    reload()
    await waitFor(() => expect(said()).toContain('1 size is not added yet: 36.'))
  })

  /** Kuinn may suggest a type, as on the real catalog. */
  const suggesting = () => {
    const answerGet = get.getMockImplementation()!
    get.mockImplementation((path, init) => (path === '/catalog/categories' ? ok({ suggest_enabled: true, items: [{ category: 'tshirts', label: 'T-shirts', group: 'topwear', enabled: true, availability: 'available', marketplaces: [] }] }) : answerGet(path, init)))
  }

  it('no type yet, and the message followed word for word: the sizes are on the product before the listing', async () => {
    suggesting()
    keepDraft({ ...JEANS, category: '', kuinnSuggests: true, sizes: ticked('M', 'L') })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('2 sizes wait for a type: M and L. Choose the type on the product page, then come back here to add them.'))
    expect(said()).toContain('Kuinn is suggesting a type.')
    // Asking for the listing first would leave the sizes out.
    expect(said()).not.toMatch(/ask for the listing/i)
    await userEvent.click(send())
    expect(s.navigate).toHaveBeenCalledWith({ to: '/products/$productId', params: { productId: 'p1' } })
    // Chosen on the product page. Then back here, in the same tab.
    rows[0]!.category = 'tshirts'
    cleanup()
    open()
    await waitFor(() => expect(said()).toContain('2 sizes are not added yet: M and L.'))
    expect(screen.getByTestId('check-rows').textContent).not.toContain('Not chosen yet')
    expect(send().textContent).toBe('Add the sizes')
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('Write my listing'))
    expect(document.body.textContent).not.toMatch(/once the product has a type|left out/)
    expect(sent('/listings/generate')).toHaveLength(0)
    await userEvent.click(send())
    await waitFor(() => expect(title()).toBe('Kuinn is writing your listing'))
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: M L', 'listing asked'])
    expect(readUnfinished('t1')).toBeNull()
  })

  it('no type yet and no sizes: the listing is still asked for on the product page', async () => {
    suggesting()
    keepDraft({ ...JEANS, category: '', kuinnSuggests: true })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('Kuinn is suggesting a type. Choose it on the product page, then ask for the listing.'))
  })

  it('the type is chosen in another tab: this one sees it when the person comes back to it', async () => {
    keepDraft({ ...JEANS, category: '', notListed: true, sizes: ticked('S', 'M') })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('2 sizes wait for a type: S and M.'))
    rows[0]!.category = 'tshirts'
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(send().textContent).toBe('Add the sizes'))
    expect(sent('/products/bulk')).toHaveLength(0)
  })

  it('the type is chosen and the listing asked for on the product page: the sizes are left out, and no second listing is offered', async () => {
    keepDraft({ ...JEANS, category: '', notListed: true, sizes: ticked('S', 'M') })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('2 sizes wait for a type'))
    rows[0]!.category = 'tshirts'
    listings = [{ marketplace: 'amazon', status: 'generating', product_id: 'p1' }]
    cleanup()
    open()
    await waitFor(() => expect(said()).toContain('Sizes S and M were left out.'))
    expect(screen.getByTestId('check-rows').textContent).not.toContain('Not chosen yet')
    expect(send().textContent).toBe('See it')
  })

  it('a type without sizes is chosen: the sizes are not sent, and the listing can be asked for', async () => {
    keepDraft({ ...JEANS, category: '', notListed: true, sizes: ticked('S', 'M') })
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('2 sizes wait for a type'))
    rows[0]!.category = 'home_decor_lamps'
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(send().textContent).toBe('Write my listing'))
    expect(said()).not.toMatch(/size/i)
  })

  it('"Save, write later" saves the sizes too and asks for no listing (I11)', async () => {
    jeansSaved()
    await press('guided-save-only')
    await waitFor(() => expect(said()).toContain('No listing is written yet.'))
    expect(story).toEqual(['product saved', 'sizes sent', 'sizes added: 30 32 34 36'])
    expect(send().textContent).toBe('Write my listing')
  })

  it('"Save, write later" with a refused size: Try again never writes', async () => {
    refused = { '36': 'the size is refused' }
    jeansSaved()
    await press('guided-save-only')
    await waitFor(() => expect(said()).toContain('1 size is not added yet: 36.'))
    expect(send().textContent).toBe('Try again')
    refused = {}
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('Write my listing'))
    expect(sent('/listings/generate')).toHaveLength(0)
  })

  it('a title changed on the product page meanwhile is not put back', async () => {
    refused = { '36': 'the size is refused' }
    jeansSaved()
    await userEvent.click(send())
    await waitFor(() => expect(said()).toContain('1 size is not added yet: 36.'))
    rows[0]!.title = 'Blue jeans, washed'
    refused = {}
    await userEvent.click(send())
    await waitFor(() => expect(uploads).toHaveLength(2))
    expect(uploads[1]!.text).toContain('KS-1,,"Blue jeans, washed",jeans')
  })

  it('more colours or a price per size: the product is saved, its sizes are kept for the page that opens (F09)', async () => {
    keepDraft({ ...JEANS, sizes: ticked('30', '32') })
    open('sizes')
    await press('more-sizes')
    await waitFor(() => expect(s.navigate).toHaveBeenCalledWith({ to: '/add/variants', search: { product: 'p1', on: 'amazon' } }))
    expect(sent('/products/bulk')).toHaveLength(0)
    expect(readUnfinished('t1')?.sizes?.left).toEqual(['30', '32'])
  })
})
