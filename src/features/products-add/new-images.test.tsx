import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingImage } from './new-images-model'
import { placePending } from './new-images-model'
import { NewProductImages } from './new-images'

afterEach(cleanup)

const img = (over: Partial<PendingImage>): PendingImage => ({
  localId: Math.random().toString(36),
  file: new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
  previewUrl: 'blob:a',
  slot: 'main',
  role: null,
  multipartKey: 'k',
  stage: { kind: 'queued' },
  ...over,
})

const setup = (images: PendingImage[] = []) => {
  const onAdd = vi.fn()
  const onRemove = vi.fn()
  render(<NewProductImages images={images} onAdd={onAdd} onRemove={onRemove} onRetry={vi.fn()} />)
  return { onAdd, onRemove }
}

describe('guided form photos (SI12)', () => {
  it('shows the four tiles, Front first, each sending its slot and role', async () => {
    const { onAdd } = setup()
    expect(screen.getAllByTestId(/^photo-slot-(front|back|close_up|size_chart)$/).map((t) => t.dataset.testid)).toEqual([
      'photo-slot-front',
      'photo-slot-back',
      'photo-slot-close_up',
      'photo-slot-size_chart',
    ])
    // Saving works without a photo, so no tile says "Required"; the row of three has its own "Recommended" caption.
    expect(screen.queryByText('Required')).toBeNull()
    expect(screen.queryByTestId('photo-slot-needed')).toBeNull()
    const caption = screen.getByTestId('photo-slots-recommended')
    expect(caption.textContent).toBe('Recommended')
    expect(caption.compareDocumentPosition(screen.getByTestId('photo-slot-front')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(caption.compareDocumentPosition(screen.getByTestId('photo-slot-back')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(screen.getByTestId('photo-slot-back')).queryByText('Recommended')).toBeNull()
    const f = new File(['x'], 'back.jpg', { type: 'image/jpeg' })
    await userEvent.upload(screen.getByLabelText('Back photo file'), f)
    expect(onAdd).toHaveBeenCalledWith([f], 'secondary', 'back')
    await userEvent.upload(screen.getByLabelText('Front photo file'), f)
    expect(onAdd).toHaveBeenLastCalledWith([f], 'main', null)
    await userEvent.upload(screen.getByLabelText('Size chart photo file'), f)
    expect(onAdd).toHaveBeenLastCalledWith([f], 'size_chart', null)
  })

  it('the Front tile says who needs it, for the ticked marketplaces only', () => {
    render(<NewProductImages images={[]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} sellOn={['amazon', 'flipkart']} />)
    expect(screen.getAllByTestId('photo-slot-needed').map((e) => e.textContent)).toEqual(['Needed for Amazon and Flipkart'])
    expect(within(screen.getByTestId('photo-slot-front')).getByTestId('photo-slot-needed')).toBeTruthy()
  })

  it('keeps More photos collapsed until opened, then adds other kinds', async () => {
    const { onAdd } = setup()
    expect(screen.queryByLabelText('Photo files')).toBeNull()
    await userEvent.click(screen.getByTestId('more-photos-toggle'))
    await userEvent.click(screen.getByRole('radio', { name: 'Lifestyle' }))
    const f = new File(['x'], 'l.jpg', { type: 'image/jpeg' })
    await userEvent.upload(screen.getByLabelText('Photo files'), [f, f])
    expect(onAdd).toHaveBeenCalledWith([f, f], 'lifestyle', null)
  })

  it('shows a chosen photo in its tile with its state, and removes it', async () => {
    const back = img({ slot: 'secondary', role: 'back' })
    const { onRemove } = setup([img({ stage: { kind: 'staged', productId: 'p', storageKey: 'k' } }), back])
    expect(within(screen.getByTestId('photo-slot-front')).getByText('Ready')).toBeTruthy()
    expect(screen.queryByTestId('photo-slot-needed')).toBeNull()
    expect(within(screen.getByTestId('photo-slot-back')).getByText('Uploads when you save')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Remove back photo' }))
    expect(onRemove).toHaveBeenCalledWith(back.localId)
  })

  it('a refused photo gives its whole reason under the tiles, once, and the tile points to it', () => {
    const REASON = 'WebP photos cannot be checked. Save the photo as JPG or PNG and add it again.'
    setup([img({ slot: 'secondary', role: 'back', stage: { kind: 'invalid', message: REASON } })])
    const tile = screen.getByTestId('photo-slot-back')
    expect(within(tile).getByRole('alert').textContent).toBe('Not added, see below')
    expect(within(tile).getByText('Not added, see below').className).not.toContain('line-clamp')
    const line = screen.getByText(REASON, { exact: false })
    expect(line.closest('[role=alert]')!.textContent).toBe(`Back: ${REASON}`)
    expect(tile.contains(line)).toBe(false)
    // Nothing went up, so there is nothing to try again.
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('never cuts the reason under a photo in More photos', () => {
    const REASON = 'This photo is 14 MB. A photo can be 10 MB at most. Save a smaller copy and add it again.'
    setup([img({ slot: 'lifestyle', stage: { kind: 'invalid', message: REASON } }), img({ slot: 'lifestyle' })])
    expect(screen.getByText(REASON).className).not.toContain('line-clamp')
    expect(screen.getByText('Uploads when you save').className).toContain('line-clamp-2')
  })

  it('a new photo replaces the one in its tile; More photos keep adding', () => {
    const front = img({})
    const back = img({ slot: 'secondary', role: 'back' })
    const extra = img({ slot: 'secondary' })
    const newBack = img({ slot: 'secondary', role: 'back' })
    const { next, dropped } = placePending([front, back, extra], [newBack])
    expect(dropped).toEqual([back])
    expect(next).toEqual([front, extra, newBack])
    const another = img({ slot: 'secondary' })
    expect(placePending(next, [another]).dropped).toEqual([])
    // An unreadable file never pushes the good one out.
    expect(placePending([front], [img({ stage: { kind: 'invalid', message: 'x' } })]).dropped).toEqual([])
  })
})

describe('guided form photo checklist (feedback 7)', () => {
  const rule = (view: string, requirement: 'required' | 'recommended' | 'optional', amazon = requirement, flipkart = requirement) => ({
    view,
    label: { front: 'Front', back: 'Back', close_up: 'Close-up', size_chart: 'Size chart', lifestyle: 'Lifestyle' }[view]!,
    slot: ({ front: 'main', back: 'secondary', close_up: 'secondary', size_chart: 'size_chart', lifestyle: 'lifestyle' } as Record<string, string>)[view]!,
    role: view === 'back' || view === 'close_up' ? view : null,
    requirement,
    why: `Why ${view}`,
    amazon,
    flipkart,
  })
  const KURTA = [rule('front', 'required'), rule('back', 'recommended'), rule('close_up', 'recommended'), rule('size_chart', 'required', 'required', 'optional')] as never[]

  it('draws the tiles from the checklist and says what approval will need', () => {
    render(<NewProductImages images={[img({ slot: 'main' })]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} views={KURTA} sellOn={['amazon']} />)
    expect(screen.queryByTestId('photo-slots-recommended')).toBeNull()
    expect(within(screen.getByTestId('photo-slot-back')).getByTestId('photo-slot-level').textContent).toBe('Recommended')
    expect(within(screen.getByTestId('photo-slot-size_chart')).getByTestId('photo-slot-needed').textContent).toBe('Needed for Amazon')
    expect(screen.getByTestId('photo-needed').textContent).toContain('Needed before approval: Size chart.')
    expect(screen.getByTestId('photo-recommended').textContent).toBe('Recommended: Back, Close-up.')
  })

  it('takes the ticked marketplace level, and a typed chart meets the size chart', () => {
    render(<NewProductImages images={[img({ slot: 'main' })]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} views={KURTA} sellOn={['flipkart']} />)
    expect(within(screen.getByTestId('photo-slot-size_chart')).getByTestId('photo-slot-level').textContent).toBe('Optional')
    expect(screen.queryByTestId('photo-needed')).toBeNull()
    cleanup()
    render(<NewProductImages images={[img({ slot: 'main' })]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} views={KURTA} sellOn={['amazon']} hasChart />)
    expect(within(screen.getByTestId('photo-slot-size_chart')).getByText('Chart entered')).toBeTruthy()
    expect(screen.queryByTestId('photo-needed')).toBeNull()
  })
})
