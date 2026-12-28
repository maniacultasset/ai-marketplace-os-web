import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import type { LeftOutFile, PendingImage } from './new-images-model'
import { leftOutLines, MAX_PHOTOS, photoErrorText, photoRulesText, placePending, PhotoTooSlow, sortFiles } from './new-images-model'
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

const setup = (images: PendingImage[] = [], leftOut: LeftOutFile[] = []) => {
  const onAdd = vi.fn()
  const onRemove = vi.fn()
  const onRetry = vi.fn()
  render(<NewProductImages images={images} leftOut={leftOut} onAdd={onAdd} onRemove={onRemove} onRetry={onRetry} />)
  return { onAdd, onRemove, onRetry }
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
    // The last screen of the form says what is still needed: the tiles carry no marks.
    expect(screen.queryByText(/Required|Recommended/)).toBeNull()
    expect(screen.queryByTestId('photo-slot-needed')).toBeNull()
    const f = new File(['x'], 'back.jpg', { type: 'image/jpeg' })
    await userEvent.upload(screen.getByLabelText('Back photo file'), f)
    expect(onAdd).toHaveBeenCalledWith([f], 'secondary', 'back')
    await userEvent.upload(screen.getByLabelText('Front photo file'), f)
    expect(onAdd).toHaveBeenLastCalledWith([f], 'main', null)
    await userEvent.upload(screen.getByLabelText('Size chart photo file'), f)
    expect(onAdd).toHaveBeenLastCalledWith([f], 'size_chart', null)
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

  it('a left-out file is named with its whole reason under the tiles, once, and the tile points to it', () => {
    const REASON = 'WebP photos cannot be checked. Save the photo as JPG or PNG and add it again.'
    setup([], [{ slot: 'secondary', role: 'back', name: 'back view.webp', reason: REASON }])
    const tile = screen.getByTestId('photo-slot-back')
    expect(within(tile).getByRole('alert').textContent).toBe('Not added, see below')
    expect(within(tile).getByText('Not added, see below').className).not.toContain('line-clamp')
    const line = screen.getByTestId('photo-problem-back')
    expect(line.getAttribute('role')).toBe('alert')
    expect(line.textContent).toBe(`Back: back view.webp was not added. ${REASON}`)
    expect(tile.contains(line)).toBe(false)
    // Nothing went up, so there is nothing to try again.
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('a bad file beside a good photo: the photo still shows, and the line names only the file', () => {
    setup([img({ slot: 'secondary', role: 'back' })], [{ slot: 'secondary', role: 'back', name: 'notes.pdf', reason: 'This file type is not supported. Use a JPG or PNG photo.' }])
    expect(within(screen.getByTestId('photo-slot-back')).getByText('Uploads when you save')).toBeTruthy()
    expect(screen.getByTestId('photo-problem-back').textContent).toContain('notes.pdf was not added.')
  })

  it('names the files left out of More photos, and never cuts the reason under a photo there', async () => {
    const REASON = 'The server did not take it.'
    setup(
      [img({ slot: 'lifestyle', stage: { kind: 'failed', error: new ApiError({ status: 400, type: 'BAD_REQUEST' as never, message: REASON }) } }), img({ slot: 'lifestyle' })],
      [{ slot: 'lifestyle', role: null, name: 'big.png', reason: 'The image is over 10 MB. Use a smaller one.' }],
    )
    expect(screen.getByTestId('photo-problem-more').textContent).toBe('big.png was not added. The image is over 10 MB. Use a smaller one.')
    expect(screen.getByText('The request could not be sent.').className).not.toContain('line-clamp')
    expect(screen.getByText('Uploads when you save').className).toContain('line-clamp-2')
  })

  it('a photo that was sent but not joined is named, with Try again', async () => {
    const back = img({ slot: 'secondary', role: 'back', stage: { kind: 'failed', error: new ApiError({ status: 0, type: 'NETWORK', message: 'x' }) } })
    const { onRetry } = setup([back])
    expect(screen.getByTestId('photo-problem-back').textContent).toContain('Back: Can\'t reach the server.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledWith(back.localId)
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
  })
})

describe('which chosen files are added', () => {
  const FRONT = { slot: 'main', role: null } as const
  const MORE = { slot: 'secondary', role: null } as const
  const jpg = (name: string, size = 3) => new File(['x'.repeat(size)], name, { type: 'image/jpeg', lastModified: 1 })
  const lines = (list: PendingImage[], files: File[], place: Parameters<typeof sortFiles>[2]) => leftOutLines(sortFiles(list, files, place).left)

  it('a wrong type names the file and says that JPG or PNG works', () => {
    const pdf = new File(['x'], 'label.pdf', { type: 'application/pdf' })
    // A phone photo often comes with no type at all.
    const heic = new File(['x'], 'IMG_1.HEIC', { type: '' })
    expect(sortFiles([], [pdf, heic], MORE).take).toEqual([])
    expect(lines([], [pdf, heic], MORE)).toEqual(['label.pdf, IMG_1.HEIC were not added. This file type is not supported. Use a JPG or PNG photo.'])
  })

  it('a photo over 10 MB is refused at once, with the reason', () => {
    const big = jpg('big.jpg')
    Object.defineProperty(big, 'size', { value: 10_485_761 })
    expect(lines([], [big], FRONT)).toEqual(['big.jpg was not added. The image is over 10 MB. Use a smaller one.'])
  })

  it('several files on one tile: the first good one is taken, and the line names the others', () => {
    const pdf = new File(['x'], 'label.pdf', { type: 'application/pdf' })
    const { take } = sortFiles([], [pdf, jpg('a.jpg'), jpg('b.jpg', 4), jpg('c.jpg', 5)], FRONT)
    expect(take.map((f) => f.name)).toEqual(['a.jpg'])
    expect(lines([], [jpg('a.jpg'), jpg('b.jpg', 4), jpg('c.jpg', 5)], FRONT)).toEqual(['b.jpg, c.jpg were not added. This place holds one photo. Add the others under More photos.'])
  })

  it('the same file twice is added once, and the line says where it is', () => {
    expect(sortFiles([], [jpg('a.jpg'), jpg('a.jpg')], MORE).take).toHaveLength(1)
    expect(lines([], [jpg('a.jpg'), jpg('a.jpg')], MORE)).toEqual(['a.jpg was not added. It was chosen twice, so it is added once.'])
    expect(lines([img({ file: jpg('a.jpg') })], [jpg('a.jpg')], MORE)).toEqual(['a.jpg was not added. It is already added as Front.'])
    // Another photo with the same name is another photo.
    expect(lines([img({ file: jpg('a.jpg') })], [jpg('a.jpg', 9)], MORE)).toEqual([])
  })

  it('over 20 photos the new ones are left out by name, never an old one in silence', () => {
    const have = Array.from({ length: MAX_PHOTOS - 1 }, (_, i) => img({ slot: 'secondary', file: jpg(`old-${i}.jpg`, i + 1) }))
    const { take } = sortFiles(have, [jpg('n1.jpg', 50), jpg('n2.jpg', 51), jpg('n3.jpg', 52)], MORE)
    expect(take.map((f) => f.name)).toEqual(['n1.jpg'])
    expect(lines(have, [jpg('n1.jpg', 50), jpg('n2.jpg', 51), jpg('n3.jpg', 52)], MORE)).toEqual(['n2.jpg, n3.jpg were not added. You can add 20 photos here, and more on the product page later.'])
    // A new Front takes the old one's place, so a full product still takes it.
    const full = [...have, img({ file: jpg('front.jpg', 90) })]
    expect(sortFiles(full, [jpg('front-2.jpg', 91)], FRONT).take).toHaveLength(1)
  })
})

describe('photo words', () => {
  it('names a marketplace, and the white background, only when it is ticked, and says it does not stop the save', () => {
    expect(photoRulesText(['amazon'])).toBe('JPG or PNG, up to 10 MB each. Kuinn checks them against the rules of Amazon after you save. Amazon wants a white background on the front photo. Another background does not stop the save.')
    expect(photoRulesText(['flipkart'])).toBe('JPG or PNG, up to 10 MB each. Kuinn checks them against the rules of Flipkart after you save.')
    expect(photoRulesText([])).toBe('JPG or PNG, up to 10 MB each.')
    render(<NewProductImages images={[]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} sellOn={['flipkart']} />)
    expect(screen.getByTestId('photo-rules').textContent).not.toContain('Amazon')
  })

  it('says why a photo did not go up', () => {
    const err = (status: number) => new ApiError({ status, type: 'RATE_LIMITED' as never, message: 'x' })
    expect(photoErrorText(err(429))).toBe('Kuinn is still checking other photos. Try again in a minute.')
    expect(photoErrorText(err(500))).not.toContain('checking other photos')
    expect(photoErrorText(new PhotoTooSlow())).toBe('Sending it took too long. Check your connection and try again.')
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

  it('draws the tiles from the checklist, and says what approval will need under More photos', async () => {
    render(<NewProductImages images={[img({ slot: 'main' })]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} views={KURTA} sellOn={['amazon']} />)
    expect(screen.queryByTestId('photo-slot-level')).toBeNull()
    expect(screen.queryByTestId('photo-slot-needed')).toBeNull()
    expect(screen.queryByTestId('photo-needed')).toBeNull()
    await userEvent.click(screen.getByTestId('more-photos-toggle'))
    expect(screen.getByTestId('photo-needed').textContent).toContain('Needed before approval: Size chart.')
    expect(screen.getByTestId('photo-recommended').textContent).toBe('Recommended: Back, Close-up.')
  })

  it('takes the ticked marketplace level, and a typed chart meets the size chart', async () => {
    render(<NewProductImages images={[img({ slot: 'main' })]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} views={KURTA} sellOn={['flipkart']} />)
    await userEvent.click(screen.getByTestId('more-photos-toggle'))
    expect(screen.getByTestId('photo-recommended')).toBeTruthy()
    expect(screen.queryByTestId('photo-needed')).toBeNull()
    cleanup()
    render(<NewProductImages images={[img({ slot: 'main' })]} onAdd={vi.fn()} onRemove={vi.fn()} onRetry={vi.fn()} views={KURTA} sellOn={['amazon']} hasChart />)
    expect(within(screen.getByTestId('photo-slot-size_chart')).getByText('Chart entered')).toBeTruthy()
    await userEvent.click(screen.getByTestId('more-photos-toggle'))
    expect(screen.queryByTestId('photo-needed')).toBeNull()
  })
})
