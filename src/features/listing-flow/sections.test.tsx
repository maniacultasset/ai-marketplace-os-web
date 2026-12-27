import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ActionState, ListingDetail } from '@/features/listings/model'
import type { ErrorItem } from './gates'
import { openRecommended } from './recommended'
import type { ListingRequirements } from './sections-model'

const save = vi.fn()
const regenerate = vi.fn()
let paused = false
vi.mock('@/features/listings/api', () => ({
  useSaveContent: () => ({ mutate: save, isPending: false }),
  useRegenerateListing: () => ({ mutate: regenerate, isPending: false }),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; params?: unknown; search?: unknown; children: ReactNode }) => {
    const { params: _p, search: _s, ...attrs } = rest as Record<string, unknown>
    return (
      <a href={to} {...(attrs as object)}>
        {children}
      </a>
    )
  },
}))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => paused }))
vi.mock('@/features/listings/job-memory', () => ({ rememberJob: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() }, toastError: vi.fn() }))

const { SectionCards } = await import('./sections')

afterEach(cleanup)
beforeEach(() => {
  // The lists keep their active row in view; jsdom cannot scroll.
  Element.prototype.scrollIntoView ??= () => {}
  save.mockReset()
  regenerate.mockReset()
  paused = false
})

const ON: ActionState = { show: true, enabled: true }

function listing(over: Partial<ListingDetail> = {}, content: Partial<NonNullable<ListingDetail['content']>> = {}): ListingDetail {
  return {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    status: 'validated',
    marketplace_state: 'not_submitted',
    current_version_id: 'v1',
    status_changed_at: '2026-11-11T09:00:00Z',
    created_at: '2026-11-11T09:00:00Z',
    updated_at: '2026-11-11T09:00:00Z',
    locked_paths: [],
    affected_sections: [],
    content: {
      product_id: 'p1',
      marketplace: 'amazon',
      category: 'ethnic_wear_kurta_sets',
      version: 1,
      content: { title: 'Cotton kurta set', bullets: ['Soft cotton', 'Straight fit'], description: 'A cotton kurta set.' },
      keywords: { search_terms: ['kurta'], hidden_terms: ['cotton kurta'] },
      attributes: { pattern: 'solid', color: 'Blue', sleeve_count: 2 },
      attribute_sources: { color: 'color' },
      ...content,
    },
    ...over,
  } as ListingDetail
}

const REQ: ListingRequirements = {
  listing_id: 'l1',
  marketplace: 'amazon',
  category: 'ethnic_wear_kurta_sets',
  rules_version: 3,
  has_template: true,
  fields: [
    { path: 'content.title', max_chars: 200, min_chars: 5, banned_terms: ['best', 'guaranteed', 'free shipping', 'cheap', 'sale', 'offer'], banned_count: 9, rules: [] },
    { path: 'content.bullets', max_items: 5, banned_count: 0 },
    { path: 'content.bullets[*]', max_chars: 500, banned_count: 0 },
    { path: 'content.description', max_chars: 2000, banned_count: 0 },
    { path: 'keywords.hidden_terms', max_bytes: 250, banned_count: 0 },
    { path: '*', banned_count: 0, rules: ['No links, web addresses, emails or phone numbers.'] },
  ],
  attributes: [
    { key: 'color', level: 'required', allowed_count: 0 },
    { key: 'fabric_type', level: 'required', value_type: 'enum', allowed_values: ['Cotton', 'Silk'], allowed_count: 2 },
    { key: 'pattern', level: 'optional', value_type: 'enum', allowed_values: ['Solid', 'Printed'], allowed_count: 2 },
    { key: 'fit', level: 'recommended', allowed_count: 0 },
  ],
}

function show(
  l: ListingDetail,
  findings: ErrorItem[] = [],
  states: { edit?: ActionState; regenerate?: ActionState } = {},
  requirements: ListingRequirements | null | 'loading' = REQ,
) {
  const onSaved = vi.fn()
  render(
    <TooltipProvider>
      <SectionCards
        listing={l}
        etag='"v1"'
        findings={findings}
        editState={states.edit ?? ON}
        regenerateState={states.regenerate ?? ON}
        onSaved={onSaved}
        requirements={requirements === 'loading' ? undefined : requirements}
      />
    </TooltipProvider>,
  )
  return { onSaved }
}

const card = (s: string) => within(screen.getByTestId(`section-${s}`))
const lastBody = () => save.mock.calls.at(-1)![0].body

describe('Section cards', () => {
  it('shows one card per section, each with its own counter', () => {
    show(listing())
    for (const s of ['title', 'bullets', 'description', 'keywords', 'attributes']) expect(screen.getByTestId(`section-${s}`)).toBeTruthy()
    expect(screen.getByTestId('section-title-count').textContent).toBe('16 / 200')
    expect(screen.getByTestId('section-bullets-count').textContent).toBe('2 / 5')
    expect(screen.getByTestId('section-keywords-count').textContent).toBe('18 / 250 bytes')
    expect(screen.getByTestId('section-attributes-count').textContent).toBe('3 values · 1 required missing')
  })

  it('shows each section’s marketplace rules read from the backend, and no limit without them', async () => {
    show(listing())
    expect(card('title').getByTestId('section-title-rules').textContent).toContain('Up to 200 characters, at least 5 characters.')
    expect(card('title').getByTestId('section-title-rules').textContent).toContain('“best”, “guaranteed”, “free shipping”, “cheap”, “sale” and 4 more')
    expect(card('title').getByTestId('section-title-rules').textContent).toContain('No links, web addresses')
    expect(card('bullets').getByTestId('section-bullets-rules').textContent).toContain('Up to 5 key features, each up to 500 characters.')
    expect(card('keywords').getByTestId('section-keywords-rules').textContent).toContain('up to 250 bytes in all')
    const attributes = card('attributes').getByTestId('section-attributes-rules').textContent
    expect(attributes).toContain('Amazon needs color, fabric type for this category.')
    expect(attributes).toContain('Pattern: Solid, Printed.')
    await userEvent.click(card('title').getByRole('button', { name: 'Show all' }))
    expect(card('title').getByTestId('section-title-rules').textContent).toContain('“offer” and 3 more')
    cleanup()
    show(listing({ marketplace: 'flipkart' }), [], {}, null)
    expect(screen.getByTestId('section-title-count').textContent).toBe('16 characters')
    expect(screen.getByTestId('section-bullets-count').textContent).toBe('2 key features')
    expect(screen.queryByTestId('section-title-rules')).toBeNull()
  })

  it('holds the counters while the rules load', () => {
    show(listing(), [], {}, 'loading')
    expect(screen.getByTestId('section-title-count').textContent).toBe('')
    expect(screen.queryByTestId('section-title-warning')).toBeNull()
  })

  it('keeps the marketplace’s rules on one closed line, open while editing or with something to fix', async () => {
    const isOpen = (s: string) => (screen.getByTestId(`section-${s}-rules`) as HTMLDetailsElement).open
    const banned = { field: 'content.title', error_code: 'BANNED_TERM', message: 'Title contains the banned term best.', severity: 'error' } as ErrorItem
    show(listing())
    for (const s of ['title', 'bullets', 'description', 'keywords', 'attributes']) expect(isOpen(s)).toBe(false)
    expect(card('title').getByText('What Amazon allows')).toBeTruthy()
    await userEvent.click(screen.getByTestId('section-title-edit'))
    expect(isOpen('title')).toBe(true)
    expect(isOpen('bullets')).toBe(false)
    cleanup()
    show(listing(), [banned])
    expect(isOpen('title')).toBe(true)
    expect(isOpen('description')).toBe(false)
  })

  it('folds the recommended attributes that are not set into one row, never a required one', () => {
    const rec = { field: 'attributes.fit', error_code: 'MISSING_ATTRIBUTE', message: 'missing', severity: 'warning', source: 'rules_engine' } as ErrorItem
    show(listing(), [rec])
    const fold = screen.getByTestId('section-attributes-recommended') as HTMLDetailsElement
    expect(fold.open).toBe(false)
    expect(within(fold).getByText('1 recommended to add (optional)')).toBeTruthy()
    expect(within(fold).getByTestId('section-attributes-add-fit')).toBeTruthy()
    expect(within(fold).queryByTestId('section-attributes-row-fabric_type')).toBeNull()
    expect(screen.getByTestId('section-attributes-row-fabric_type')).toBeTruthy()
    // said once: no second "Recommended to add" line on the row or under the card
    expect(screen.queryByText('Recommended to add. Not needed for approval.')).toBeNull()
    // the "See 1 recommended" link in the checks opens it
    openRecommended()
    expect(fold.open).toBe(true)
  })

  it('keeps an attribute with an error out of the fold', () => {
    const wrong = { field: 'attributes.fit', error_code: 'VALUE_NOT_ALLOWED', message: 'Fit is not accepted.', severity: 'error' } as ErrorItem
    show(listing(), [wrong])
    expect(screen.queryByTestId('section-attributes-recommended')).toBeNull()
    expect(screen.getByTestId('section-attributes-notes-fit').textContent).toContain('Fit is not accepted.')
  })

  it('shows each attribute’s level, its allowed values while they help, and the required ones the listing lacks', async () => {
    show(listing())
    // Closed on the row until editing or something is wrong with the value; the full list is one click away.
    expect(within(screen.getByTestId('section-attributes-row-pattern')).queryByText('Allowed: Solid, Printed.')).toBeNull()
    expect(within(screen.getByTestId('section-attributes-row-fabric_type')).getByText('Allowed: Cotton, Silk.')).toBeTruthy()
    const color = within(screen.getByTestId('section-attributes-row-color'))
    expect(color.getByText('Required')).toBeTruthy()
    const fabric = within(screen.getByTestId('section-attributes-row-fabric_type'))
    expect(fabric.getByText(/Not set/)).toBeTruthy()
    expect(fabric.getByTestId('section-attributes-add-fabric_type')).toBeTruthy()
    expect(within(screen.getByTestId('section-attributes-row-fit')).getByText('Recommended')).toBeTruthy()
    await userEvent.click(screen.getByTestId('section-attributes-edit'))
    expect(within(screen.getByTestId('section-attributes-row-pattern')).getByText('Allowed: Solid, Printed.')).toBeTruthy()
  })

  describe('a value each variant holds (held_by_variants)', () => {
    /** A style with colours and sizes: no colour of its own, and the backend says the variants hold it. */
    const style = () => listing({}, { attributes: { pattern: 'solid', fabric_type: 'Cotton' }, attribute_sources: {} })
    const held = (key: string, level: 'required' | 'recommended' = 'required'): ListingRequirements => ({
      ...REQ,
      attributes: [...REQ.attributes!.filter((a) => a.key !== key), { key, level, allowed_values: ['Blue', 'Red'], allowed_count: 2, held_by_variants: true }],
    })
    const color = () => screen.getByTestId('section-attributes-row-color')

    it('says it is set on each variant, counts nothing missing and gives no link to add it', () => {
      show(style(), [], {}, held('color'))
      expect(screen.getByTestId('section-attributes-count').textContent).toBe('2 values')
      expect(color().textContent).toBe('ColorRequiredSet on each variant.')
      expect(screen.queryByTestId('section-attributes-add-color')).toBeNull()
      expect(within(color()).getByText('Required').className).not.toContain('attention')
    })

    it('never folds it into "recommended to add"', () => {
      show(style(), [], {}, held('color', 'recommended'))
      expect(within(screen.getByTestId('section-attributes-recommended')).queryByTestId('section-attributes-row-color')).toBeNull()
      expect(color().textContent).toContain('Set on each variant.')
    })

    it('gives an optional one its row too, so the seller sees where the size is', () => {
      show(style(), [], {}, { ...REQ, attributes: [...REQ.attributes!, { key: 'size', level: 'optional', allowed_count: 0, held_by_variants: true }, { key: 'season', level: 'optional', allowed_count: 0, held_by_variants: false }] })
      expect(screen.getByTestId('section-attributes-row-size').textContent).toBe('SizeSet on each variant.')
      expect(screen.queryByTestId('section-attributes-row-season')).toBeNull()
    })

    it('shows the listing’s own value when it has one', () => {
      show(listing(), [], {}, held('color'))
      expect(color().textContent).toContain('Blue')
      expect(color().textContent).not.toContain('Set on each variant')
    })

    it.each([
      ['a backend that says no', { held_by_variants: false }],
      ['an older backend that says nothing', {}],
    ])('stays missing on %s', (_, field) => {
      show(style(), [], {}, { ...REQ, attributes: [{ key: 'color', level: 'required', allowed_count: 0, ...field }] })
      expect(screen.getByTestId('section-attributes-count').textContent).toBe('2 values · 1 required missing')
      expect(color().textContent).toContain('Not set. Add it on the product page, then check again.')
      expect(screen.getByTestId('section-attributes-add-color')).toBeTruthy()
      expect(within(color()).getByText('Required').className).toContain('attention')
    })
  })

  it('saves only the title, with the rest of the content as it is', async () => {
    const { onSaved } = show(listing())
    await userEvent.click(card('title').getByTestId('section-title-edit'))
    const input = screen.getByTestId('section-title-input')
    await userEvent.clear(input)
    await userEvent.type(input, 'Blue cotton kurta set')
    expect(screen.getByText(/Kuinn writes nothing new/)).toBeTruthy()
    await userEvent.click(screen.getByTestId('section-title-save'))
    expect(lastBody()).toEqual({
      content: { title: 'Blue cotton kurta set', bullets: ['Soft cotton', 'Straight fit'], description: 'A cotton kurta set.' },
    })
    expect(save.mock.calls[0]![0].etag).toBe('"v1"')
    const saved = listing({ status: 'blocked' })
    save.mock.calls[0]![1].onSuccess({ data: saved, etag: '"v2"' })
    expect(onSaved).toHaveBeenCalledWith('title', saved)
  })

  it('points a blank title at the field and does not save', async () => {
    show(listing())
    await userEvent.click(screen.getByTestId('section-title-edit'))
    await userEvent.clear(screen.getByTestId('section-title-input'))
    await userEvent.click(screen.getByTestId('section-title-save'))
    expect(save).not.toHaveBeenCalled()
    const input = screen.getByTestId('section-title-input')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('Write a title.')
  })

  it('warns at the marketplace limit without blocking the save', async () => {
    show(listing({}, { content: { title: 'x'.repeat(205), bullets: ['a'], description: 'd' } }))
    expect(screen.getByTestId('section-title-warning').textContent).toContain('Amazon allows 200 characters')
    await userEvent.click(screen.getByTestId('section-title-edit'))
    await userEvent.click(screen.getByTestId('section-title-save'))
    expect(save).toHaveBeenCalledOnce()
  })

  it('edits key features one input each: add, remove, and a per-feature counter', async () => {
    show(listing())
    await userEvent.click(screen.getByTestId('section-bullets-edit'))
    await userEvent.click(screen.getByLabelText('Remove key feature 1'))
    await userEvent.click(screen.getByTestId('section-bullets-add'))
    await userEvent.type(screen.getByTestId('section-bullets-input-1'), 'Machine wash')
    await userEvent.click(screen.getByTestId('section-bullets-save'))
    expect(lastBody().content.bullets).toEqual(['Straight fit', 'Machine wash'])
    expect(lastBody().content.title).toBe('Cotton kurta set')
  })

  it('flags a key feature over the hard cap at that input', async () => {
    show(listing())
    await userEvent.click(screen.getByTestId('section-bullets-edit'))
    const input = screen.getByTestId('section-bullets-input-0')
    await userEvent.clear(input)
    await userEvent.click(input)
    await userEvent.paste('y'.repeat(1001))
    await userEvent.click(screen.getByTestId('section-bullets-save'))
    expect(save).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  it('counts search terms and backend keywords as the one value the marketplace gets', async () => {
    const words = (search_terms: string[], hidden_terms: string[] = []) => listing({}, { keywords: { search_terms, hidden_terms } })
    const count = () => screen.getByTestId('section-keywords-count').textContent
    show(words(['kurta']))
    expect(count()).toBe('5 / 250 bytes')
    cleanup()
    show(words(['kurta', 'linen'], [' Kurta ', 'ethnic']))
    expect(count()).toBe('18 / 250 bytes')
    // It follows the search terms while they are edited.
    await userEvent.click(screen.getByTestId('section-keywords-edit'))
    await userEvent.clear(screen.getByTestId('section-keywords-search'))
    expect(count()).toBe('12 / 250 bytes')
    cleanup()
    // Three bytes per Hindi letter.
    show(words(['कुर्ता']))
    expect(count()).toBe('18 / 250 bytes')
  })

  it('warns when search terms alone, or both lists together, are over the byte limit', () => {
    const words = (search_terms: string[], hidden_terms: string[] = []) => listing({}, { keywords: { search_terms, hidden_terms } })
    const warning = () => screen.queryByTestId('section-keywords-warning')?.textContent
    show(words(['a'.repeat(120), 'b'.repeat(130)]))
    expect(warning()).toContain('Amazon allows 250 bytes of search terms and backend keywords together.')
    cleanup()
    show(words(['a'.repeat(120)], ['b'.repeat(130)]))
    expect(warning()).toContain('Amazon allows 250 bytes')
    cleanup()
    show(words(['a'.repeat(120)], ['b'.repeat(129)]))
    expect(warning()).toBeUndefined()
    cleanup()
    // Kuinn's own check counts a repeat inside the backend list, so that still warns.
    show(words([], ['a'.repeat(130), 'A'.repeat(130)]))
    expect(warning()).toContain('Amazon allows 250 bytes of backend keywords.')
    cleanup()
    show(words(['a'.repeat(120), 'b'.repeat(130)]), [], {}, null)
    expect(warning()).toBeUndefined()
  })

  it('saves search terms and backend keywords, and counts the bytes of both', async () => {
    show(listing())
    await userEvent.click(screen.getByTestId('section-keywords-edit'))
    const hidden = screen.getByTestId('section-keywords-hidden')
    await userEvent.clear(hidden)
    await userEvent.type(hidden, 'kurta, ethnic')
    expect(screen.getByTestId('section-keywords-count').textContent).toBe('12 / 250 bytes')
    await userEvent.click(screen.getByTestId('section-keywords-save'))
    expect(lastBody().keywords).toEqual({ search_terms: ['kurta'], hidden_terms: ['kurta', 'ethnic'] })
    expect(lastBody().content.title).toBe('Cotton kurta set')
  })

  it('says why the agent chose each search term, folded until asked', async () => {
    show(
      listing(
        {},
        {
          keywords: { search_terms: ['kurta', 'seller term'], hidden_terms: ['cotton kurta'] },
          keyword_reasons: [
            { term: 'kurta', reason: 'The product type shoppers search for.', source: 'category', fact_keys: [], used_in: ['title', 'backend'] },
            { term: 'cotton kurta', reason: 'Names the fabric.', source: 'product_facts', fact_keys: ['attributes.fabric_type'], used_in: ['backend'] },
          ],
        },
      ),
    )
    const why = card('keywords').getByTestId('section-keywords-why')
    expect(why.tagName).toBe('DETAILS')
    expect((why as HTMLDetailsElement).open).toBe(false)
    await userEvent.click(within(why).getByText('Why these terms'))
    expect(within(why).getByText('Why: The product type shoppers search for.')).toBeTruthy()
    expect(within(why).getByText('Usual for this category · Used in the title and backend keywords')).toBeTruthy()
    expect(within(why).getByText('From your product: Fabric type · Used in backend keywords')).toBeTruthy()
    // the seller's own term has no reason, so no row is made up for it
    expect(within(why).queryByText('seller term')).toBeNull()
  })

  it('shows no reasons block for a listing written before reasons existed', () => {
    show(listing())
    expect(card('keywords').queryByTestId('section-keywords-why')).toBeNull()
  })

  it('edits attribute values in their own type and keeps product values read-only', async () => {
    show(listing())
    expect(card('attributes').getByText('· from your product')).toBeTruthy()
    await userEvent.click(screen.getByTestId('section-attributes-edit'))
    expect(screen.queryByTestId('section-attributes-input-color')).toBeNull()
    const count = screen.getByTestId('section-attributes-input-sleeve_count')
    await userEvent.clear(count)
    await userEvent.type(count, 'two')
    await userEvent.click(screen.getByTestId('section-attributes-save'))
    expect(save).not.toHaveBeenCalled()
    await userEvent.clear(count)
    await userEvent.type(count, '3')
    await userEvent.click(screen.getByTestId('section-attributes-save'))
    expect(lastBody().attributes).toEqual({ pattern: 'solid', color: 'Blue', sleeve_count: 3 })
  })

  it('offers the allowed values under the box, and Yes or No in our own list', async () => {
    show(listing({}, { attributes: { pattern: 'solid', is_lined: false, style: ['Casual', 'Party'] }, attribute_sources: {} }), [], {}, {
      ...REQ,
      attributes: [...REQ.attributes!, { key: 'style', level: 'optional', allowed_values: ['Casual', 'Formal'], allowed_count: 2 }],
    })
    await userEvent.click(screen.getByTestId('section-attributes-edit'))
    // Several values in one box: a suggestion would replace them all, so none are offered.
    await userEvent.click(screen.getByTestId('section-attributes-input-style'))
    expect(screen.queryByRole('option')).toBeNull()
    await userEvent.click(screen.getByTestId('section-attributes-input-pattern'))
    await userEvent.click(screen.getByRole('option', { name: 'Printed' }))
    const lined = within(screen.getByTestId('section-attributes-row-is_lined')).getByRole('combobox')
    expect(lined.textContent).toBe('No')
    expect((lined as HTMLButtonElement).labels![0]!.htmlFor).toBe(lined.id)
    lined.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(await screen.findByRole('option', { name: 'Yes' }))
    await userEvent.click(screen.getByTestId('section-attributes-save'))
    expect(lastBody().attributes).toEqual({ pattern: 'Printed', is_lined: true, style: ['Casual', 'Party'] })
  })

  it('sends an untouched attribute value exactly as stored', async () => {
    const blend = ['Cotton, polyester blend', ' Viscose ']
    show(listing({}, { attributes: { material_mix: blend, pattern: ' solid ', sleeve_count: 2 }, attribute_sources: {} }))
    await userEvent.click(screen.getByTestId('section-attributes-edit'))
    const count = screen.getByTestId('section-attributes-input-sleeve_count')
    await userEvent.clear(count)
    await userEvent.type(count, '3')
    await userEvent.click(screen.getByTestId('section-attributes-save'))
    expect(lastBody().attributes).toEqual({ material_mix: blend, pattern: ' solid ', sleeve_count: 3 })
  })

  it('names the attribute the server refused as a product value', async () => {
    const { ApiError } = await import('@/api/errors')
    show(listing())
    await userEvent.click(screen.getByTestId('section-attributes-edit'))
    await userEvent.click(screen.getByTestId('section-attributes-save'))
    save.mock.calls[0]![1].onError(
      new ApiError({ type: 'VALIDATION_FAILED', status: 422, message: 'Invalid', details: [{ loc: ['body', 'attributes', 'pattern'], msg: 'x' }] }),
    )
    expect((await screen.findByRole('alert')).textContent).toContain('Pattern comes from your product.')
  })

  it('regenerates only its own section', async () => {
    show(listing())
    await userEvent.click(screen.getByTestId('section-description-regenerate'))
    expect(regenerate.mock.calls[0]![0]).toMatchObject({ instructions: null, sections: ['description'] })
  })

  it('shows a lock, unlocks with the content unchanged, and asks for an unlock before a rewrite', async () => {
    show(listing({ locked_paths: ['content.title'] }))
    expect(screen.getByTestId('section-title-locked').textContent).toContain('Locked: your edit is kept.')
    expect(screen.queryByTestId('section-description-locked')).toBeNull()
    // the rewrite is refused while every path of the section is locked
    expect(screen.getByTestId('section-title-regenerate').getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(screen.getByTestId('section-title-unlock'))
    expect(lastBody()).toEqual({
      content: { title: 'Cotton kurta set', bullets: ['Soft cotton', 'Straight fit'], description: 'A cotton kurta set.' },
      unlock: ['content.title'],
    })
  })

  it('keeps a partly locked keywords section rewritable', () => {
    show(listing({ locked_paths: ['keywords.search_terms'] }))
    expect(screen.getByTestId('section-keywords-locked')).toBeTruthy()
    expect(screen.getByTestId('section-keywords-regenerate').getAttribute('aria-disabled')).toBeNull()
  })

  it('shows each finding beside its field, and keeps it there while editing', async () => {
    const bullet = { field: 'content.bullets[1]', error_code: 'FIELD_TOO_LONG', message: 'Bullet 2 is too long.', severity: 'error' } as ErrorItem
    const title = { field: 'content.title', error_code: 'BANNED_TERM', message: 'Title contains the banned term best.', severity: 'error' } as ErrorItem
    const hidden = { field: 'keywords.hidden_terms', error_code: 'BYTE_BUDGET_EXCEEDED', message: 'Backend keywords are over 250 bytes.', severity: 'error' } as ErrorItem
    const attr = { field: 'attributes.fabric_type', error_code: 'MISSING_ATTRIBUTE', message: 'missing', severity: 'error' } as ErrorItem
    const general = { field: 'keywords.language', error_code: 'PATTERN_MISMATCH', message: 'Keywords look odd.', severity: 'warning' } as ErrorItem
    show(listing(), [bullet, title, hidden, attr, general])
    expect(screen.getByTestId('section-bullets-notes-1').textContent).toContain('too long')
    expect(screen.queryByTestId('section-bullets-notes-0')).toBeNull()
    expect(screen.getByTestId('section-title-notes').textContent).toContain('banned term')
    expect(screen.getByTestId('section-keywords-hidden-notes').textContent).toContain('over 250 bytes')
    expect(screen.queryByTestId('section-keywords-search-notes')).toBeNull()
    // a missing attribute is said once, by its own row, and never falls back to the card's list
    expect(screen.getByTestId('section-attributes-row-fabric_type').textContent).toContain('Not set.')
    expect(screen.queryByTestId('section-attributes-notes-fabric_type')).toBeNull()
    expect(card('attributes').queryByTestId('section-attributes-findings')).toBeNull()
    // only what no field shows is listed on the card
    expect(card('bullets').queryByTestId('section-bullets-findings')).toBeNull()
    expect(card('keywords').getByTestId('section-keywords-findings').textContent).toContain('Keywords look odd.')
    await userEvent.click(screen.getByTestId('section-title-edit'))
    expect(screen.getByTestId('section-title-input')).toBeTruthy()
    expect(screen.getByTestId('section-title-notes').textContent).toContain('banned term')
    await userEvent.click(screen.getByTestId('section-bullets-edit'))
    expect(screen.getByTestId('section-bullets-notes-1').textContent).toContain('too long')
  })

  it('puts a 422 refusal on the field it names', async () => {
    const { ApiError } = await import('@/api/errors')
    show(listing())
    await userEvent.click(screen.getByTestId('section-bullets-edit'))
    await userEvent.click(screen.getByTestId('section-bullets-save'))
    save.mock.calls[0]![1].onError(
      new ApiError({ type: 'VALIDATION_FAILED', status: 422, message: 'Invalid', details: [{ loc: ['body', 'content', 'bullets', 1], msg: 'too long' }] }),
    )
    const notes = await screen.findByTestId('section-bullets-notes-1')
    expect(within(notes).getByRole('alert')).toBeTruthy()
    expect(screen.getByTestId('section-bullets-input-1').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByTestId('section-bullets-input-0').getAttribute('aria-invalid')).toBe('false')
  })

  it('holds the rewrite while AI is paused and hides it for a role without the right', () => {
    paused = true
    show(listing(), [], { regenerate: { show: true, enabled: true } })
    expect(screen.getByTestId('section-title-regenerate').getAttribute('aria-disabled')).toBe('true')
    cleanup()
    paused = false
    show(listing(), [], { regenerate: { show: false, enabled: false } })
    expect(screen.queryByTestId('section-title-regenerate')).toBeNull()
  })
})
