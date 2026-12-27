import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeUnfinished, type SizesLeft } from './guided-draft'
import { emptyGuided } from './guided-model'
import { openPhotos } from './kept-photos'
import { startSave } from './running-save'
import { WaitingSizes } from './waiting-sizes'

/** The product page says which sizes of the add form still wait, before its own button closes the door on them. */

const s = vi.hoisted(() => ({ mayAdd: true }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => () => s.mayAdd }))

const product = (category: string | null) => ({ id: 'p1', category, archived_at: null })
const keep = (sizes: Partial<SizesLeft> = {}) =>
  writeUnfinished('t1', {
    product: { id: 'p1', sku: 'KS-1', title: 'Blue tee', category: null, created_at: '2026-12-27T10:00:00Z', parent_product_id: null },
    values: emptyGuided(),
    photos: [],
    asked: false,
    writes: [],
    sizes: { left: ['M', 'L'], file: null, job: null, why: {}, reason: null, closed: false, ...sizes },
  })
const note = () => screen.queryByTestId('waiting-sizes')

beforeEach(() => {
  localStorage.clear()
  s.mayAdd = true
})
afterEach(cleanup)

describe('sizes that wait, on the product page', () => {
  it('no category yet: the category comes first, then the sizes', () => {
    keep()
    render(<WaitingSizes product={product(null)} listed={false} />)
    expect(note()!.textContent).toContain('2 sizes wait for a category: M and L')
    expect(note()!.textContent).toContain('Choose the category here, then add the sizes. Ask for the listing after that.')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('with a category: add them before the listing, with the way back to the form', () => {
    keep()
    render(<WaitingSizes product={product('tshirts')} listed={false} />)
    expect(note()!.textContent).toContain('2 sizes are not added yet: M and L')
    expect(note()!.textContent).toContain('Add them before you ask for the listing. A listing written first leaves them out.')
    expect(screen.getByRole('link', { name: 'Add the sizes' }).getAttribute('href')).toBe('/add/guided')
  })

  it('one size is said as one', () => {
    keep({ left: ['M'] })
    render(<WaitingSizes product={product('tshirts')} listed={false} />)
    expect(note()!.textContent).toContain('1 size is not added yet: M')
    expect(note()!.textContent).toContain('Add it before you ask for the listing. A listing written first leaves it out.')
    expect(screen.getByRole('link').textContent).toBe('Add the size')
  })

  it('says nothing while the form’s save still runs in this tab', () => {
    keep()
    const run = startSave('t1', { kind: 'write', photos: openPhotos({ tenantId: 't1', userId: 'u1', draft: null }), values: emptyGuided(), saved: null })
    const view = render(<WaitingSizes product={product('tshirts')} listed={false} />)
    expect(note()).toBeNull()
    run.end({ saved: null, said: { formError: null, conflict: null, writeErrors: {}, errors: {} }, out: null })
    view.rerender(<WaitingSizes product={product('tshirts')} listed={false} />)
    expect(note()).toBeTruthy()
  })

  it.each([
    ['nothing is left', () => writeUnfinished('t1', null), product('tshirts'), false],
    ['they are for another product', () => keep(), { ...product('tshirts'), id: 'p2' }, false],
    ['they were left out on purpose', () => keep({ closed: true }), product('tshirts'), false],
    ['they are being added', () => keep({ job: { importId: 'i', jobId: 'j' } }), product('tshirts'), false],
    ['a listing was asked for already', () => keep(), product('tshirts'), true],
    ['the product is archived', () => keep(), { ...product('tshirts'), archived_at: '2026-12-27T10:00:00Z' }, false],
    ['this person may not add products', () => (keep(), (s.mayAdd = false)), product('tshirts'), false],
  ])('says nothing when %s', (_when, start, p, listed) => {
    start()
    render(<WaitingSizes product={p} listed={listed} />)
    expect(note()).toBeNull()
  })
})
