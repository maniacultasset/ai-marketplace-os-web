import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogCategory } from './catalog-categories'
import { APPAREL_CATEGORIES } from './categories'
import { UNMAPPED_CATEGORY_HINT } from './category-options'
import { CategoryCodes, CategorySelect, matchCategory, NOT_LISTED_NOTE, OwnWordsSheetHelp } from './category-select'
import { isExactCategory, OTHER_CLOTHING, OWN_WORDS_HINT } from './own-words'
import { CATALOG_OFF, CATALOG_OLD, CATALOG_ON, NEVER_SHOWN } from '@/test/other-clothing'

const catalogNow = vi.hoisted(() => ({ items: null as unknown }))
vi.mock('./catalog-categories', async (orig) => ({
  ...(await orig<object>()),
  useCatalogCategories: () => ({ data: catalogNow.items ? { items: catalogNow.items } : undefined }),
}))

// cmdk (the category search) measures its list; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

function Harness({ catalog, onChange = vi.fn() }: { catalog?: CatalogCategory[] | null; onChange?: (s: string) => void }) {
  const [value, setValue] = useState('')
  const [notListed, setNotListed] = useState(false)
  return (
    <CategorySelect
      id="c"
      value={value}
      onChange={(s) => {
        setValue(s)
        setNotListed(false)
        onChange(s)
      }}
      lampsEnabled={false}
      catalog={catalog}
      notListed={notListed}
      onNotListed={() => {
        setValue('')
        setNotListed(true)
      }}
    />
  )
}

describe('CategorySelect', () => {
  it('is a dropdown, not a text field, with a plain placeholder', () => {
    render(<CategorySelect id="c" value="" onChange={vi.fn()} lampsEnabled={false} />)
    const trigger = screen.getByRole('combobox', { name: /Category/ })
    expect(trigger.textContent).toContain('Choose a category')
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('shows the plain name of the chosen category', () => {
    render(<CategorySelect id="c" value="tshirts" onChange={vi.fn()} lampsEnabled={false} />)
    expect(screen.getByRole('combobox', { name: /Category/ }).textContent).toContain('T-shirts')
  })

  it('says when an old value has no template', () => {
    render(<CategorySelect id="c" value="kurtas" onChange={vi.fn()} lampsEnabled={false} />)
    expect(screen.getByText(UNMAPPED_CATEGORY_HINT)).toBeTruthy()
  })

  it('client feedback 17 Nov: groups the list and finds a category by another word', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(screen.getByTestId('c-trigger'))
    const headings = [...document.querySelectorAll('[cmdk-group-heading]')].map((h) => h.textContent)
    expect(headings).toEqual(['Topwear', 'Bottomwear', 'Ethnic'])
    expect(screen.getByRole('option', { name: 'Track pants' })).toBeTruthy()
    await userEvent.type(screen.getByPlaceholderText('Search categories'), 'denim')
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Jeans', 'My category isn’t here'])
    await userEvent.click(screen.getByRole('option', { name: 'Jeans' }))
    expect(onChange).toHaveBeenCalledWith('jeans')
    expect(screen.getByTestId('c-trigger').textContent).toContain('Jeans')
  })

  it('uses the backend group, and a slug map when the backend sends none', async () => {
    const catalog: CatalogCategory[] = [
      // An older backend sends no `group` (the contract now defaults it to `other`).
      { category: 'tshirts', label: 'T-shirts', enabled: true } as CatalogCategory,
      { category: 'jeans', label: 'Jeans', enabled: true } as CatalogCategory,
      { category: 'sarees', label: 'Sarees', enabled: true, group: 'ethnic', availability: 'draft' },
    ]
    render(<Harness catalog={catalog} />)
    await userEvent.click(screen.getByTestId('c-trigger'))
    const groups = [...document.querySelectorAll('[cmdk-group]')].filter((g) => g.querySelector('[cmdk-group-heading]'))
    expect(groups.map((g) => [g.querySelector('[cmdk-group-heading]')!.textContent, within(g as HTMLElement).getAllByRole('option').map((o) => o.textContent)])).toEqual([
      ['Topwear', ['T-shirts']],
      ['Bottomwear', ['Jeans']],
      ['Ethnic', ['Sarees']],
    ])
  })

  it('"My category isn’t here" leaves the category empty and shows a calm note', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(screen.getByTestId('c-trigger'))
    await userEvent.click(screen.getByTestId('category-not-listed'))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByTestId('c-not-listed-note').textContent).toBe(NOT_LISTED_NOTE)
    expect(screen.getByTestId('c-trigger').textContent).toContain('My category isn’t here')
    // Picking a category afterwards clears the note.
    await userEvent.click(screen.getByTestId('c-trigger'))
    await userEvent.click(screen.getByRole('option', { name: 'Shorts' }))
    expect(screen.queryByTestId('c-not-listed-note')).toBeNull()
  })

  it('offers no "My category isn’t here" unless the form can save without a category', async () => {
    render(<CategorySelect id="c" value="" onChange={vi.fn()} lampsEnabled={false} />)
    await userEvent.click(screen.getByTestId('c-trigger'))
    expect(screen.queryByTestId('category-not-listed')).toBeNull()
  })
})

describe('W3C-41: availability in the picker', () => {
  const mp = (support_level: 'unsupported' | 'api_validated' | 'live_tested', publishable: boolean) => [
    { marketplace: 'amazon' as const, product_type: 'X', product_type_name: 'X', template_version: 3, support_level, publishable },
  ]
  const catalog: CatalogCategory[] = [
    { category: 'tshirts', label: 'T-shirts', enabled: true, group: 'topwear', availability: 'draft', marketplaces: mp('api_validated', false) },
    { category: 'shirts', label: 'Shirts', enabled: false, group: 'topwear', availability: 'not_available', marketplaces: mp('unsupported', false) },
    { category: 'jeans', label: 'Jeans', enabled: true, group: 'bottomwear', availability: 'available', marketplaces: mp('live_tested', true) },
    { category: 'home_decor_lamps', label: 'Lamps', enabled: true, group: 'home', availability: 'not_available', marketplaces: mp('unsupported', false) },
  ]

  it('never offers a switch-gated category, and keeps lamps and T-shirts whatever their availability says', async () => {
    const onChange = vi.fn()
    render(<Harness catalog={catalog} onChange={onChange} />)
    await userEvent.click(screen.getByTestId('c-trigger'))
    const names = screen.getAllByRole('option').map((o) => o.querySelector('span')?.textContent ?? o.textContent)
    expect(names).toEqual(['T-shirts', 'Jeans', 'Lamps', 'My category isn’t here'])
    expect(screen.queryByRole('option', { name: /Shirts$/ })).toBeNull()
    await userEvent.type(screen.getByPlaceholderText('Search categories'), 'shirts')
    expect(screen.getAllByRole('option').map((o) => o.querySelector('span')?.textContent ?? o.textContent)).toEqual(['T-shirts', 'My category isn’t here'])
    await userEvent.click(screen.getByRole('option', { name: 'T-shirts' }))
    expect(onChange).toHaveBeenCalledWith('tshirts')
  })

  it('shows availability as a quiet word, not as a block', async () => {
    const onChange = vi.fn()
    render(<Harness catalog={catalog} onChange={onChange} />)
    await userEvent.click(screen.getByTestId('c-trigger'))
    const notes = screen.getAllByTestId('category-option-note')
    expect(notes.map((n) => n.textContent)).toEqual(['Detailed checks'])
    // Polish: a long name wraps beside its note at 320px; it is never cut off with an ellipsis.
    for (const o of screen.getAllByRole('option')) expect(o.querySelector('span')?.className ?? '').not.toContain('truncate')
    expect(screen.getByRole('option', { name: /Jeans/ }).getAttribute('aria-disabled')).not.toBe('true')
    expect(screen.getByRole('option', { name: 'Lamps' }).getAttribute('aria-disabled')).not.toBe('true')
    await userEvent.click(screen.getByRole('option', { name: 'Lamps' }))
    expect(onChange).toHaveBeenCalledWith('home_decor_lamps')
  })
})

describe('CategoryCodes', () => {
  it('lists the CSV code for each category, with lamps only while their switch is on', () => {
    const view = render(<CategoryCodes lampsEnabled={false} />)
    const list = screen.getByTestId('category-codes')
    expect(list.querySelectorAll('li')).toHaveLength(7)
    expect(list.textContent).toContain('Kurta setsethnic_wear_kurta_sets')
    expect(list.textContent).toContain('Track pantstrack_pants')
    expect(list.textContent).toContain('T-shirtstshirts')
    expect(list.textContent).not.toContain('home_decor_lamps')
    view.rerender(<CategoryCodes lampsEnabled />)
    expect(screen.getByTestId('category-codes').textContent).toContain('home_decor_lamps')
  })

  it('holds its place while the lamps switch is read', () => {
    render(<CategoryCodes lampsEnabled={null} />)
    const list = screen.getByTestId('category-codes')
    expect(list.getAttribute('aria-busy')).toBe('true')
    expect(list.querySelectorAll('li')).toHaveLength(2)
  })
})

describe('the seller’s own words', () => {
  function Own({ catalog, start = '', onUse = vi.fn() }: { catalog: CatalogCategory[] | null; start?: string; onUse?: (w: string) => void }) {
    const [v, setV] = useState({ value: start ? OTHER_CLOTHING : '', words: start })
    const [notListed, setNotListed] = useState(false)
    return (
      <CategorySelect
        id="c"
        value={v.value}
        words={v.words}
        onChange={(value) => setV({ value, words: '' })}
        onUseWords={(words) => {
          setV({ value: OTHER_CLOTHING, words })
          onUse(words)
        }}
        lampsEnabled={false}
        catalog={catalog}
        notListed={notListed}
        onNotListed={() => setNotListed(true)}
      />
    )
  }
  const openPicker = () => userEvent.click(screen.getByTestId('c-trigger'))
  const search = () => screen.getByRole('combobox', { name: 'Categories' })
  const options = () => screen.getAllByRole('option').map((o) => o.textContent)

  it('offers them as the last row, also when another category matches, and shows them once picked', async () => {
    const onUse = vi.fn()
    render(<Own catalog={CATALOG_ON} onUse={onUse} />)
    await openPicker()
    expect(options()).toEqual(['T-shirts', 'Jeans'])
    expect(screen.getByTestId('category-own-words-hint').textContent).toBe('Not in the list? Type your own words.')
    expect(screen.queryByTestId('category-not-listed')).toBeNull()
    await userEvent.type(search(), 'top')
    expect(options()).toEqual(['T-shirts', 'Use ‘top’'])
    await userEvent.clear(search())
    await userEvent.type(search(), 'tank tops')
    expect(options()).toEqual(['Use ‘tank tops’'])
    expect(document.body.textContent).not.toContain('No category matches')
    // The only row is the picked one, so Enter takes it.
    await userEvent.keyboard('{Enter}')
    expect(onUse).toHaveBeenCalledWith('tank tops')
    expect(screen.getByTestId('c-trigger').textContent).toBe('Tank tops')
    expect(screen.getByText(OWN_WORDS_HINT)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(NEVER_SHOWN)
    await openPicker()
    expect(screen.getByTestId('category-own-words-current').textContent).toBe('Tank tops')
  })

  it('offers nothing for an exact category name', async () => {
    render(<Own catalog={CATALOG_ON} />)
    await openPicker()
    await userEvent.type(search(), 'T-Shirts')
    expect(options()).toEqual(['T-shirts'])
  })

  it.each([
    ['on', CATALOG_ON, ['T-shirts']],
    ['off', CATALOG_OFF, ['T-shirts', 'My category isn’t here']],
  ])('finds a category however its name is spaced or marked, with own words %s', async (_, catalog, rows) => {
    render(<Own catalog={catalog} />)
    for (const text of ['T shirts', 't-shirts.', 'T  SHIRTS', 'tshirts!']) {
      await openPicker()
      await userEvent.type(search(), text)
      expect(options(), text).toEqual(rows)
      expect(document.body.textContent).not.toContain('No category matches')
      await userEvent.keyboard('{Enter}')
      expect(screen.getByTestId('c-trigger').textContent, text).toBe('T-shirts')
    }
  })

  it('never hides the own words row for a name the list does not show', () => {
    const spellings = (name: string) => [name, name.toUpperCase(), `${name}!`, ...['', '-', '_', '  ', '.'].map((by) => name.replace(/[-_ ]+/g, by)), name.replace(/^(.)/, '$1 ')]
    for (const c of APPAREL_CATEGORIES)
      for (const text of [...spellings(c.label), ...spellings(c.value)]) {
        expect(isExactCategory(text, APPAREL_CATEGORIES), text).toBe(true)
        expect(matchCategory(c.value, text, [c.label]), text).toBe(1)
      }
  })

  it('does not join separate words into a match', () => {
    // "Topwear" + "tee" would hold "weartee" if the words were joined.
    expect(matchCategory('tshirts', 'wear-tee', ['T-shirts', 'Topwear', 'tee'])).toBe(0)
    expect(matchCategory('tshirts', 'saree', ['T-shirts', 'Topwear', 'tee'])).toBe(0)
    expect(matchCategory('tshirts', '!!', ['T-shirts'])).toBe(0)
  })

  it.each([
    ['the switch is off', CATALOG_OFF],
    ['the server does not know the row', CATALOG_OLD],
    ['the list could not be read', null],
  ])('is exactly as before when %s', async (_, catalog) => {
    render(<Own catalog={catalog} />)
    await openPicker()
    expect(options().at(-1)).toBe('My category isn’t here')
    expect(options()).not.toContain('Other clothing')
    await userEvent.type(screen.getByPlaceholderText('Search categories'), 'tank tops')
    expect(options()).toEqual(['My category isn’t here'])
    expect(screen.getByText('No category matches.')).toBeTruthy()
    expect(screen.queryByTestId('category-own-words-hint')).toBeNull()
  })

  it('keeps showing saved words after the switch goes off', () => {
    render(<Own catalog={CATALOG_OFF} start="tank_tops" />)
    expect(screen.getByTestId('c-trigger').textContent).toBe('Tank tops')
  })

  it('the spreadsheet help names the two columns only while they work', () => {
    const at = (items: CatalogCategory[] | null) => {
      const qc = new QueryClient()
      catalogNow.items = items
      render(
        <QueryClientProvider client={qc}>
          <OwnWordsSheetHelp />
        </QueryClientProvider>,
      )
      const text = screen.queryByTestId('own-words-sheet-help')?.textContent ?? null
      cleanup()
      return text
    }
    expect(at(CATALOG_ON)).toBe('Not in the list? Put other_clothing in category and your own words in product_type, for example tank tops.')
    expect(at(CATALOG_OFF)).toBeNull()
    expect(at(CATALOG_OLD)).toBeNull()
    expect(at(null)).toBeNull()
  })
})
