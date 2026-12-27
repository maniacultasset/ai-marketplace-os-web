import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { signInTo } from '@/test/two-brands'
import type { Action } from '@/lib/permissions'
import type { GroupMember, InboxGroup } from './model'

const post = vi.fn()
const get = vi.fn()
const can = vi.hoisted(() => ({ actions: new Set<string>() }))
const ai = vi.hoisted(() => ({ paused: false }))
// What the mocked brand card's save hands back: the PATCH reply's `affected_listings`.
const brandSave = vi.hoisted(() => ({ affected: undefined as unknown }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), api: { POST: (...a: unknown[]) => post(...a), GET: (...a: unknown[]) => get(...a) } }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => (a: string) => can.actions.has(a) }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => ai.paused }))
vi.mock('@/features/brand/party-card', () => ({
  BrandPartyCard: ({ role, canEdit, onSaved }: { role: string; canEdit: boolean; onSaved?: (set: boolean, affected?: unknown) => void }) => (
    <div data-testid="party-card" data-role={role} data-can-edit={canEdit}>
      <button type="button" onClick={() => onSaved?.(true, brandSave.affected)} data-testid="party-save">
        Save
      </button>
    </div>
  ),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, search, ...rest }: { to: string; children: ReactNode; search?: { item?: string } }) => (
    <a href={`${to}?item=${search?.item ?? ''}`} {...rest}>
      {children}
    </a>
  ),
}))

const { GroupDetail } = await import('./group-detail')

const AT = '2026-11-15T09:30:00Z'
const U = (n: number) => `0b1c2d3e-0000-4000-8000-${String(n).padStart(12, '0')}`
const OWNER: Action[] = ['tenant:read', 'product:import', 'listing:regenerate', 'listing:edit', 'settings:manage']

const member = (i: number, over: Partial<GroupMember> = {}): GroupMember => ({
  task_id: U(1000 + i),
  product_id: U(100 + i),
  sku: `KTEST-${String(i).padStart(3, '0')}`,
  title: `Kurta ${i}`,
  listing_ids: [U(200 + i)],
  has_value: false,
  at: AT,
  issue_ids: [],
  items: 1,
  ...over,
})

const group = (over: Partial<InboxGroup> = {}): InboxGroup => ({
  key: 't|missing_fact|facts.gender|503f4d45ede0',
  item_kind: 'task',
  scope: 'product_fact',
  count: 3,
  products: 3,
  listings: 3,
  blocking: true,
  at: AT,
  field: 'gender',
  task_kind: 'missing_fact',
  answer: { kind: 'enum', allowed_values: ['women', 'men', 'unisex'] },
  categories: ['kurta_sets'],
  brand_value_set: false,
  members: [member(1), member(2), member(3, { has_value: true })],
  members_more: false,
  ...over,
})

const ok = (body: unknown, status = 200) => Promise.resolve({ data: body, error: undefined, response: new Response(JSON.stringify(body), { status }) })
const refuse = (status: number, type: string, details: unknown[] | null = null) => {
  const error = { error: { type, message: 'm', status, correlation_id: 'req-1', details, error_report: null } }
  return Promise.resolve({ data: undefined, error, response: new Response(JSON.stringify(error), { status }) })
}
const listing = (i: number, redraft = true, sections: string[] = redraft ? ['attributes'] : []) => ({
  listing_id: U(200 + i),
  product_id: U(100 + i),
  marketplace: 'amazon',
  status: 'approved',
  redraft,
  redraft_blocked: null as string | null,
  sections,
})
const job = (waiting: boolean) => ({ job_id: U(9000), status: waiting ? 'queued' : 'running', waiting_for_slot: waiting, listing_id: U(200) })

type Init = { params?: { path?: { listing_id?: string }; header?: Record<string, string> }; body?: Record<string, unknown> }
const calls = (path: string) => post.mock.calls.filter((c) => c[0] === path).map((c) => c[1] as Init)

function setup(g: InboxGroup, onDone = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <GroupDetail group={g} search={{}} onDone={onDone} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { onDone }
}

const chip = (name: RegExp) => screen.getAllByTestId('answer-chip').find((c) => name.test(c.textContent ?? ''))!

beforeEach(() => {
  // The Radix checkbox measures itself; jsdom has no ResizeObserver.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  post.mockReset()
  get.mockReset()
  can.actions = new Set(OWNER)
  ai.paused = false
  brandSave.affected = undefined
})
afterEach(cleanup)

describe('GroupDetail, one answer for many products', () => {
  it('saves for all, never sends a kept product, then redrafts by default', async () => {
    post.mockImplementation((path: string, init: Init) => {
      if (path === '/inbox/groups/answer')
        return ok({
          applied: [
            { task_id: U(1001), product_id: U(101) },
            { task_id: U(1002), product_id: U(102) },
          ],
          skipped: [],
          listings: [
            listing(1, true, ['attributes', 'bullets']),
            listing(2, true, ['bullets']),
            // Never written, and fed nothing: left out. Ready but no sections: never auto-redrafted.
            { ...listing(4, false), status: 'created', redraft_blocked: 'not_written' },
            { ...listing(7, false), redraft_blocked: 'nothing_to_redraft' },
            listing(8, true, []),
            { ...listing(5, false), redraft_blocked: 'other_questions_open', open_questions: 3 },
            { ...listing(6, false), redraft_blocked: 'busy' },
          ],
        })
      const id = init.params?.path?.listing_id
      return id === U(201) ? ok(job(false), 202) : ok(job(true), 202)
    })
    const { onDone } = setup(group())
    expect(screen.getByTestId('group-title').textContent).toBe('3 products need the gender')
    expect(screen.getByTestId('group-sub').textContent).toBe('Answer once for all of them, or pick some.')
    expect(screen.getByTestId('group-kept-note').textContent).toBe('1 has its own value and is kept as it is.')
    const kept = screen.getAllByTestId('group-member').find((r) => r.dataset.kept)!
    expect(kept.textContent).toContain('Has its own value. Kept as it is.')
    expect(screen.getByTestId('group-redraft').getAttribute('data-state')).toBe('checked')
    expect(screen.getByText('Write the affected listings again (2)')).toBeTruthy()

    fireEvent.click(screen.getByTestId('group-submit'))
    expect(screen.getByTestId('answer-error').textContent).toBe('Pick one.')
    expect(post).not.toHaveBeenCalled()

    fireEvent.click(chip(/Women/))
    expect(screen.getByTestId('group-submit').textContent).toBe('Save for 2 products')
    fireEvent.click(screen.getByTestId('group-submit'))
    await screen.findByTestId('group-result')
    const [answer] = calls('/inbox/groups/answer')
    expect(answer!.body).toEqual({ group: 't|missing_fact|facts.gender|503f4d45ede0', task_ids: [U(1001), U(1002)], value: 'women' })
    expect(answer!.params!.header!['Idempotency-Key']).toBeTruthy()
    expect(screen.getByTestId('group-result-line').textContent).toBe('Saved for 2 products. 1 already had a value and was kept.')
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ key: 't|missing_fact|facts.gender|503f4d45ede0' }), 'Saved for 2 products. 1 already had a value and was kept.')

    // Only the listings the backend says can be written again, one key each, with the sections
    // the answer feeds.
    await screen.findByTestId('group-redraft-started')
    const regens = calls('/listings/{listing_id}/regenerate')
    expect(regens.map((c) => c.params!.path!.listing_id)).toEqual([U(201), U(202)])
    expect(new Set(regens.map((c) => c.params!.header!['Idempotency-Key'])).size).toBe(2)
    expect(regens[0]!.body).toEqual({ sections: ['attributes', 'bullets'], for_answers: true })
    expect(regens[1]!.body).toEqual({ sections: ['bullets'], for_answers: true })
    // The others say why they wait; never written or fed nothing is left out.
    expect(screen.getAllByTestId('group-held-row').map((r) => r.textContent)).toEqual([
      'A listing: Still has 3 questions open. Kuinn writes it again when they’re answered.',
      'A listing: Kuinn is already writing it.',
    ])
    expect(screen.getByTestId('group-redraft-started').textContent).toBe('Writing 2 listings again. 1 is waiting for a free slot.')
  })

  it('a colour group starts with no product ticked, so one click never sets them all', async () => {
    post.mockImplementation((path: string) => {
      if (path === '/inbox/groups/answer') return ok({ applied: [{ task_id: U(1002), product_id: U(102) }], skipped: [], listings: [] })
      return ok(job(false), 202)
    })
    setup(
      group({
        key: 't|missing_fact|facts.attributes.color|aaaaaaaaaaaa',
        field: 'color',
        answer: { kind: 'enum', allowed_values: ['black', 'white', 'red'] },
      }),
    )
    expect(screen.getByTestId('group-sub').textContent).toBe('Colour can differ by product. Choose the products that share one answer.')
    expect((screen.getByTestId('group-scope-pick') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('group-scope-all') as HTMLInputElement).checked).toBe(false)
    fireEvent.click(chip(/Black/))
    expect(screen.getByTestId('group-submit').hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('group-submit').textContent).toBe('Choose products to save')
    expect(post).not.toHaveBeenCalled()

    fireEvent.click(screen.getAllByTestId('group-member-pick')[1]!)
    expect(screen.getByTestId('group-submit').textContent).toBe('Save for 1 product')
    fireEvent.click(screen.getByTestId('group-submit'))
    await screen.findByTestId('group-result')
    expect(calls('/inbox/groups/answer')[0]!.body).toEqual({ group: 't|missing_fact|facts.attributes.color|aaaaaaaaaaaa', task_ids: [U(1002)], value: 'black' })
  })

  it('a colour group with no answer form shows no tick boxes', () => {
    const colour = { field: 'color', answer: { kind: 'enum', allowed_values: ['black', 'white'] } }
    can.actions = new Set(['tenant:read'])
    setup(group(colour))
    expect(screen.getByTestId('group-no-permission')).toBeTruthy()
    expect(screen.queryAllByTestId('group-member-pick')).toHaveLength(0)
    expect(screen.getByTestId('group-sub').textContent).toBe('Answer once for all of them, or pick some.')
    cleanup()
    can.actions = new Set(OWNER)
    setup(group({ ...colour, answer: { kind: 'multi_enum', allowed_values: ['black', 'white'] } }))
    expect(screen.getByTestId('group-read-only')).toBeTruthy()
    expect(screen.queryAllByTestId('group-member-pick')).toHaveLength(0)
  })

  it('a colour group with one open product starts on it', () => {
    setup(group({ field: 'color', answer: { kind: 'enum', allowed_values: ['black'] }, members: [member(1), member(2, { has_value: true })] }))
    expect((screen.getByTestId('group-scope-all') as HTMLInputElement).checked).toBe(true)
    expect(screen.getByTestId('group-sub').textContent).toBe('Answer once for all of them, or pick some.')
  })

  it('a colour group can still be answered for all, by choosing it', () => {
    setup(group({ field: 'color', answer: { kind: 'enum', allowed_values: ['black', 'white'] } }))
    fireEvent.click(screen.getByTestId('group-scope-all'))
    fireEvent.click(chip(/Black/))
    expect(screen.getByTestId('group-submit').textContent).toBe('Save for 2 products')
  })

  it('a subset with redraft off sends only the ticked products, then offers redraft or a check', async () => {
    post.mockImplementation((path: string) => {
      if (path === '/inbox/groups/answer') return ok({ applied: [{ task_id: U(1002), product_id: U(102) }], skipped: [], listings: [listing(2)] })
      if (path === '/listings/validate') return ok({ passed: true })
      return ok(job(false), 202)
    })
    setup(group())
    fireEvent.click(screen.getByTestId('group-scope-pick'))
    const picks = screen.getAllByTestId('group-member-pick')
    // The kept product cannot be ticked.
    expect(picks.map((p) => p.hasAttribute('disabled'))).toEqual([false, false, true])
    expect(screen.getByTestId('group-submit').hasAttribute('disabled')).toBe(true)
    fireEvent.click(picks[1]!)
    fireEvent.click(screen.getByTestId('group-redraft'))
    fireEvent.click(chip(/Men/))
    expect(screen.getByTestId('group-submit').textContent).toBe('Save for 1 product')
    fireEvent.click(screen.getByTestId('group-submit'))
    await screen.findByTestId('group-result')
    expect(calls('/inbox/groups/answer')[0]!.body!.task_ids).toEqual([U(1002)])
    expect(screen.getByTestId('group-result-line').textContent).toBe('Saved for 1 product.')
    expect(calls('/listings/{listing_id}/regenerate')).toHaveLength(0)
    expect(screen.getByTestId('group-redraft-now').textContent).toBe('Write 1 listing again')
    fireEvent.click(screen.getByTestId('group-recheck'))
    await screen.findByTestId('group-recheck-result')
    expect(calls('/listings/validate')[0]!.body).toEqual({ listing_id: U(202), listing_version_id: null })
  })

  it('an answer that lands after the brand changed starts no writing there', async () => {
    post.mockImplementation((path: string) => {
      if (path !== '/inbox/groups/answer') return ok(job(false), 202)
      signInTo('t2')
      return ok({ applied: [{ task_id: U(1001), product_id: U(101) }], skipped: [], listings: [listing(1)] })
    })
    setup(group())
    fireEvent.click(chip(/Men/))
    fireEvent.click(screen.getByTestId('group-submit'))
    await waitFor(() => expect(calls('/inbox/groups/answer')).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(calls('/listings/{listing_id}/regenerate')).toHaveLength(0)
  })

  it('reports busy, limited and failed redrafts, and redrafts the rest with the same keys', async () => {
    let round = 0
    post.mockImplementation((path: string, init: Init) => {
      if (path === '/inbox/groups/answer')
        return ok({ applied: [1, 2, 3, 4].map((i) => ({ task_id: U(1000 + i), product_id: U(100 + i) })), skipped: [], listings: [1, 2, 3, 4].map((i) => listing(i)) })
      const id = init.params?.path?.listing_id
      if (round > 0) return ok(job(false), 202)
      if (id === U(201)) return ok(job(false), 202)
      if (id === U(202)) return refuse(409, 'LISTING_BUSY')
      return refuse(429, 'RATE_LIMITED')
    })
    setup(group({ members: [1, 2, 3, 4].map((i) => member(i)), count: 4, products: 4, listings: 4 }))
    fireEvent.click(chip(/Unisex/))
    fireEvent.click(screen.getByTestId('group-submit'))
    await screen.findByTestId('group-redraft-failed')
    expect(screen.getByTestId('group-redraft-started').textContent).toBe('Writing 1 listing again.')
    expect(screen.getByTestId('group-redraft-busy').textContent).toBe('One is already being written.')
    expect(screen.getByTestId('group-redraft-failed').textContent).toBe('Couldn’t start writing 2 listings again. Try again in a few minutes.')
    const first = calls('/listings/{listing_id}/regenerate')
    const keyOf = (id: string, list: Init[]) => list.find((c) => c.params!.path!.listing_id === id)?.params!.header!['Idempotency-Key']
    round = 1
    fireEvent.click(screen.getByTestId('group-redraft-rest'))
    await waitFor(() => expect(screen.queryByTestId('group-redraft-failed')).toBeNull())
    const again = calls('/listings/{listing_id}/regenerate').slice(first.length)
    expect(again.map((c) => c.params!.path!.listing_id)).toEqual([U(203), U(204)])
    expect(keyOf(U(203), again)).toBe(keyOf(U(203), first))
    expect(screen.getByTestId('group-redraft-started').textContent).toBe('Writing 3 listings again.')
  })

  it('while it starts them, says how many listings are being written again', async () => {
    post.mockImplementation((path: string) =>
      path === '/inbox/groups/answer'
        ? ok({ applied: [1, 2].map((i) => ({ task_id: U(1000 + i), product_id: U(100 + i) })), skipped: [], listings: [listing(1), listing(2)] })
        : new Promise(() => {}),
    )
    setup(group())
    fireEvent.click(chip(/Unisex/))
    fireEvent.click(screen.getByTestId('group-submit'))
    expect((await screen.findByTestId('group-redraft-progress')).textContent).toBe('Writing again… 0 of 2 listings started')
  })

  it('a value no category accepts lands under the input; nothing is redrafted', async () => {
    post.mockImplementation(() => refuse(422, 'VALIDATION_FAILED', [{ loc: ['body', 'value'], msg: 'not allowed', type: 'value_error' }]))
    setup(group())
    fireEvent.click(chip(/Women/))
    fireEvent.click(screen.getByTestId('group-submit'))
    await waitFor(() => expect(screen.getByTestId('answer-error').textContent).toBe('Not accepted for this product’s category.'))
    expect(screen.queryByTestId('group-result')).toBeNull()
    expect(calls('/listings/{listing_id}/regenerate')).toHaveLength(0)
  })

  it('without product:import there is no answer form; without listing:regenerate no redraft box', () => {
    can.actions = new Set(['tenant:read', 'listing:approve'])
    setup(group())
    expect(screen.getByTestId('group-no-permission').textContent).toBe('Only people who can edit products can answer this. Ask an owner or operator.')
    expect(screen.queryByTestId('group-submit')).toBeNull()
    cleanup()
    can.actions = new Set(['tenant:read', 'product:import'])
    setup(group())
    expect(screen.getByTestId('group-submit')).toBeTruthy()
    expect(screen.queryByTestId('group-redraft')).toBeNull()
  })

  it('AI paused: the redraft box is off and says why', () => {
    ai.paused = true
    setup(group())
    expect(screen.getByTestId('group-redraft').hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(/AI is paused/)).toBeTruthy()
  })
})

describe('GroupDetail, other scopes', () => {
  const brand = (over: Partial<InboxGroup> = {}) =>
    group({ key: 't|missing_fact|facts.manufacturer|cae91fb30742', scope: 'brand', field: 'manufacturer', answer: { kind: 'text' }, ...over })

  const ready = (i: number, sections = ['attributes']) => listing(i, true, sections)
  const held = (i: number, redraft_blocked: string) => ({ ...listing(i, false), redraft_blocked })
  const jobs = () => post.mockImplementation((path: string) => (path === '/listings/validate' ? ok({ passed: true }) : ok(job(false), 202)))

  it('brand, not set: after the save, uses the save verdicts and redrafts the ready ones at once', async () => {
    jobs()
    brandSave.affected = [ready(1), held(2, 'busy'), ready(4, ['attributes', 'bullets']), { ...held(5, 'not_written'), status: 'created' }, ready(6, [])]
    setup(brand({ members: [member(1), member(2), member(3, { has_value: true }), member(4)] }))
    expect(screen.getByTestId('group-title').textContent).toBe('3 products need a manufacturer')
    expect(screen.getByTestId('group-brand-unset').textContent).toBe('Set the manufacturer once for the brand. Every product uses it unless it has its own.')
    expect(screen.getByTestId('party-card').dataset.role).toBe('manufacturer')
    expect(screen.queryByTestId('group-redraft-now')).toBeNull()
    fireEvent.click(screen.getByTestId('party-save'))
    expect(screen.getByTestId('group-brand-set').textContent).toBe('Your brand manufacturer is set. These listings were written before that. Write them again to use it.')
    await screen.findByTestId('group-redraft-started')
    // No listing reads and no check of our own: the backend re-checked them in the save.
    expect(get).not.toHaveBeenCalled()
    expect(calls('/listings/validate')).toHaveLength(0)
    const regens = calls('/listings/{listing_id}/regenerate')
    expect(regens.map((c) => c.params!.path!.listing_id)).toEqual([U(201), U(204)])
    expect(regens[0]!.body).toEqual({ sections: ['attributes'], for_answers: true })
    expect(regens[1]!.body).toEqual({ sections: ['attributes', 'bullets'], for_answers: true })
    expect(screen.getByTestId('group-redraft-started').textContent).toBe('Writing 2 listings again.')
    expect(screen.getAllByTestId('group-held-row').map((r) => r.textContent)).toEqual(['KTEST-002 · Kurta 2: Kuinn is already writing it.'])
    expect(screen.queryByTestId('group-recheck-result')).toBeNull()
  })

  it('brand packer: the card, the copy and the title follow the group field', () => {
    setup(brand({ key: 't|missing_fact|facts.packer|aa', field: 'packer' }))
    expect(screen.getByTestId('group-title').textContent).toBe('3 products need a packer')
    expect(screen.getByTestId('group-brand-unset').textContent).toBe('Set the packer once for the brand. Every product uses it unless it has its own.')
    expect(screen.getByTestId('party-card').dataset.role).toBe('packer')
    cleanup()
    can.actions = new Set(['tenant:read', 'product:import'])
    setup(brand({ field: 'importer' }))
    expect(screen.getByTestId('group-title').textContent).toBe('3 products need an importer')
    expect(screen.getByTestId('group-brand-no-permission').textContent).toBe('Only an owner or admin can set the brand importer. You can still add it on each product.')
  })

  it('brand save with the AI paused: redrafts nothing, says why', async () => {
    ai.paused = true
    jobs()
    brandSave.affected = [held(1, 'paused'), held(2, 'paused')]
    setup(brand())
    fireEvent.click(screen.getByTestId('party-save'))
    await screen.findByTestId('group-redraft-held')
    expect(calls('/listings/{listing_id}/regenerate')).toHaveLength(0)
    expect(screen.getAllByTestId('group-held-row').map((r) => r.textContent)).toEqual([
      'KTEST-001 · Kurta 1: AI is paused.',
      'KTEST-002 · Kurta 2: AI is paused.',
    ])
  })

  it('brand save without listing:regenerate: no redraft, the check is offered', async () => {
    can.actions = new Set(['tenant:read', 'listing:edit', 'settings:manage'])
    jobs()
    brandSave.affected = [ready(1), ready(2)]
    setup(brand())
    fireEvent.click(screen.getByTestId('party-save'))
    await screen.findByTestId('group-recheck')
    expect(calls('/listings/validate')).toHaveLength(0)
    expect(calls('/listings/{listing_id}/regenerate')).toHaveLength(0)
    expect(screen.queryByTestId('group-redraft-now')).toBeNull()
  })

  it('brand save that feeds nothing: no next step', () => {
    brandSave.affected = [{ ...listing(1, false), redraft_blocked: 'nothing_to_redraft' }]
    setup(brand())
    fireEvent.click(screen.getByTestId('party-save'))
    expect(screen.queryByTestId('group-next')).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })

  it('brand, someone who cannot edit it: a read-only note', () => {
    can.actions = new Set(['tenant:read', 'product:import', 'listing:regenerate'])
    setup(brand())
    expect(screen.getByTestId('group-brand-no-permission').textContent).toBe('Only an owner or admin can set the brand manufacturer. You can still add it on each product.')
    expect(screen.queryByTestId('party-card')).toBeNull()
  })

  it('brand already set: the manual redraft writes whole listings', async () => {
    jobs()
    setup(brand({ brand_value_set: true }))
    expect(screen.getByTestId('group-brand-set')).toBeTruthy()
    expect(calls('/listings/{listing_id}/regenerate')).toHaveLength(0)
    expect(screen.getByTestId('group-redraft-now').textContent).toBe('Write 2 listings again')
    fireEvent.click(screen.getByTestId('group-redraft-now'))
    await screen.findByTestId('group-redraft-started')
    expect(calls('/listings/{listing_id}/regenerate').map((c) => c.body)).toEqual([{}, {}])
  })

  it('every product has its own value: only the check is offered', () => {
    setup(group({ members: [member(1, { has_value: true }), member(2, { has_value: true })] }))
    expect(screen.getByTestId('group-all-kept').textContent).toBe('Every product here has its own value now. Check the listings again to close these.')
    expect(screen.queryByTestId('group-redraft-now')).toBeNull()
    expect(screen.getByTestId('group-recheck')).toBeTruthy()
  })

  it('exemption: needs the confirm, sends true, and keeps barcoded products', async () => {
    post.mockImplementation((path: string) =>
      path === '/inbox/groups/answer'
        ? ok({ applied: [{ task_id: U(1001), product_id: U(101) }, { task_id: U(1002), product_id: U(102) }], skipped: [], listings: [] })
        : ok(job(false), 202),
    )
    setup(group({ key: 't|missing_fact|facts.identifier|aaaaaaaaaaaa', scope: 'exemption', field: 'identifier', answer: { kind: 'text' } }))
    expect(screen.getByTestId('group-title').textContent).toBe('3 products need a barcode')
    expect(screen.getAllByTestId('group-member').find((r) => r.dataset.kept)!.textContent).toContain('Has a barcode. Kept.')
    expect(screen.getByTestId('group-submit').textContent).toBe('Mark 2 products as exempt')
    fireEvent.click(screen.getByTestId('group-submit'))
    expect(screen.getByTestId('group-field-error').textContent).toBe('Confirm the exemption first.')
    expect(post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('group-exempt-confirm'))
    fireEvent.click(screen.getByTestId('group-submit'))
    await screen.findByTestId('group-result')
    expect(calls('/inbox/groups/answer')[0]!.body!.value).toBe(true)
    expect(screen.getByTestId('group-result-line').textContent).toBe('Marked as exempt for 2 products. 1 has a barcode and was kept.')
  })

  it('an issue group on missing photo views: one row per listing, saying how many photos it needs (prod 16 Nov)', () => {
    // Two listings each missing two required photo views (two issues at `listing`), one with one.
    const issue = (i: number, items: number) =>
      member(i, { task_id: null, issue_id: U(3000 + i * 10), issue_ids: Array.from({ length: items }, (_, k) => U(3000 + i * 10 + k)), items })
    setup(
      group({
        key: 'i|IMAGE_NON_COMPLIANT|listing|amazon|error',
        item_kind: 'issue',
        scope: 'per_item',
        task_kind: null,
        field: 'listing',
        error_code: 'IMAGE_NON_COMPLIANT',
        marketplace: 'amazon',
        answer: null,
        count: 5,
        listings: 3,
        members: [issue(1, 2), issue(2, 2), issue(3, 1)],
      }),
    )
    expect(screen.getByTestId('group-title').textContent).toBe('3 listings · Image non compliant')
    const rows = screen.getAllByTestId('group-member')
    expect(rows).toHaveLength(3)
    expect(screen.getAllByTestId('group-member-status').map((s) => s.textContent)).toEqual(['2 photos needed', '2 photos needed'])
    expect(screen.getAllByTestId('group-member-open')[0]!.getAttribute('href')).toBe(`/inbox?item=issue:${U(3010)}`)
    expect(screen.queryByTestId('group-show-all')).toBeNull()
  })

  it('an issue group on anything else counts the issues of a listing', () => {
    const row = member(1, { task_id: null, issue_id: U(3001), issue_ids: [U(3001), U(3002)], items: 2 })
    setup(group({ key: 'i|VALUE_NOT_ALLOWED|facts.color|amazon|error', item_kind: 'issue', scope: 'per_item', task_kind: null, field: 'facts.color', error_code: 'VALUE_NOT_ALLOWED', answer: null, count: 2, listings: 1, members: [row] }))
    expect(screen.getByTestId('group-member-status').textContent).toBe('2 issues')
  })

  it('an issue group on photos counts the photos of a listing', () => {
    const row = member(1, { task_id: null, issue_id: U(3001), issue_ids: [U(3001), U(3002)], items: 2 })
    setup(group({ key: 'i|IMAGE_NON_COMPLIANT|images[]|amazon|error', item_kind: 'issue', scope: 'per_item', task_kind: null, field: 'images[]', error_code: 'IMAGE_NON_COMPLIANT', answer: null, count: 2, listings: 1, members: [row] }))
    expect(screen.getByTestId('group-member-status').textContent).toBe('2 photos needed')
  })

  it('a group Kuinn is fixing asks nothing of the seller', () => {
    const sample = { status: 'open', severity: 'error', source: 'amazon_adapter', marketplace: 'amazon', lane: 'auto_repair' } as unknown as InboxGroup['sample_issue']
    setup(group({ key: 'i|FIELD_TOO_LONG|content.title|amazon|error', item_kind: 'issue', scope: 'per_item', task_kind: null, field: 'content.title', error_code: 'FIELD_TOO_LONG', answer: null, sample_issue: sample }))
    expect(screen.getByTestId('group-sub').textContent).toBe('Kuinn is working on these. Nothing to do yet.')
  })

  it('per item: the list only, each row opens its item', () => {
    setup(group({ key: 't|image_replacement|images[]|x', scope: 'per_item', task_kind: 'image_replacement', field: 'images[]', answer: null }))
    expect(screen.getByTestId('group-title').textContent).toBe('3 photos need replacing')
    expect(screen.getByTestId('group-sub').textContent).toBe('Each one needs its own fix. Open one to start.')
    expect(screen.queryByTestId('group-answer')).toBeNull()
    // The Open button says it: only the row with a value of its own has a second line.
    expect(screen.getAllByTestId('group-member')).toHaveLength(3)
    expect(screen.getByTestId('group-member-status').closest('[data-kept]')).toBeTruthy()
    expect(screen.getAllByTestId('group-member-open')[0]!.getAttribute('href')).toBe(`/inbox?item=task:${U(1001)}`)
  })
})
