import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OTHER_CLOTHING } from '@/features/products/own-words'
import { clearSession } from '@/api/session'
import { signInAs } from '@/test/forget-page'
import { changedSince, changeUnfinished, draftKey, dropSizesLeft, letGoUnfinished, madeBy, newAttempt, readDraft, readUnfinished, unfinishedKey, writeDraft, writeUnfinished, type SizesLeft, type UnfinishedSave } from './guided-draft'
import { emptyGuided, isEmptyGuided, reviveGuided, type GuidedValues } from './guided-model'

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
})

/** Every answer the form can hold, one that has no box of its own on the first screens too. */
const FULL: GuidedValues = {
  ...emptyGuided(),
  sku: 'KS-1',
  title: 'Cotton kurta set',
  category: OTHER_CLOTHING,
  productType: 'dupatta',
  styleNumber: 'ST-9',
  attrs: { fabric_type: 'Cotton', color: 'Rani Pink', fit: 'Slim', wash_care: 'Cold wash' },
  composition: [{ fibre: 'Cotton', percent: '60' }, { fibre: '', percent: '40' }],
  extra: [{ key: 'Occasion', value: 'Festive' }],
  mrp: '2499',
  sellingPrice: '1799',
  ownManufacturer: true,
  manufacturer: { ...emptyGuided().manufacturer, legal_name: 'Asha Textiles' },
  barcode: { type: 'upc', value: '123', none: false, exempt: false },
  gender: 'women',
  ownBrand: true,
  brandName: 'Loomline',
  hsn: '6204',
  country: 'IN',
  pkg: { ...emptyGuided().pkg, length: '32' },
  item: { ...emptyGuided().item, weight: '250' },
}

const save: UnfinishedSave = {
  product: { id: 'p1', sku: 'KS-1', title: 'Cotton kurta set', category: null, created_at: '2026-12-24T10:00:00Z', parent_product_id: null },
  values: FULL,
  photos: [],
  asked: true,
  writes: [{ marketplace: 'amazon', key: 'k1' }],
  sizes: null,
}
it('keeps the product, the answers and the request key, apart from the draft', () => {
  writeUnfinished('t1', save)
  expect(readUnfinished('t1')).toEqual(save)
  expect(readUnfinished('t2')).toBeNull()
  expect(readDraft('t1')).toBeNull()
})
const other: UnfinishedSave = { ...save, product: { ...save.product, id: 'p2' }, writes: [{ marketplace: 'flipkart', key: 'k2' }] }
const sizes: SizesLeft = { left: ['S', 'M'], file: null, job: null, why: {}, reason: null, closed: false }

describe('the draft', () => {
  it('opens a draft from the form that is live today with every value', () => {
    localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: FULL, savedAt: '2026-12-24T10:00:00.000Z' }))
    // It has no id: the time it was kept stands for it.
    expect(readDraft('t1')).toEqual({ values: FULL, savedAt: '2026-12-24T10:00:00.000Z', id: '2026-12-24T10:00:00.000Z', photos: [], attempts: [] })
  })

  it('is read by the older form too, with newer facts beside the old values', () => {
    const newer = { ...FULL, sizes: { picked: ['30', '32'], barcodes: { '30': '4006381333931' }, again: [] } }
    writeDraft('t1', { values: newer, photos: [{ slot: 'main', role: null, name: 'a.jpg' }], attempts: [newAttempt(FULL, { id: null, wasFree: true })], id: 'd1' })
    // The reader that shipped before this file, word for word.
    const older = () => {
      const raw = localStorage.getItem('la.guided-draft.t1.u1')
      if (!raw) return null
      const d = JSON.parse(raw) as { values?: GuidedValues; savedAt?: string }
      if (!d.values || typeof d.values.sku !== 'string' || !d.savedAt) return null
      return { values: reviveGuided(d.values), savedAt: d.savedAt }
    }
    expect(older()!.values).toMatchObject(newer)
    // It writes the draft back with the values it was given: the newer fact is still inside.
    localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify(older()))
    expect(readDraft('t1')!.values).toEqual(newer)
  })

  it('stays with its own brand', () => {
    writeDraft('t1', { values: FULL, photos: [], attempts: [], id: 'd1' })
    expect(readDraft('t2')).toBeNull()
    expect(draftKey('t1')).toBe('la.guided-draft.t1.u1')
  })

  it('is kept when only the size or weight of the product itself was typed, or only a photo was chosen', () => {
    const item = { ...emptyGuided(), item: { ...emptyGuided().item, length: '12' } }
    expect(isEmptyGuided(item)).toBe(false)
    expect(writeDraft('t1', { values: item, photos: [], attempts: [], id: 'd1' })).not.toBeNull()
    expect(readDraft('t1')!.values.item.length).toBe('12')
    writeDraft('t1', { values: emptyGuided(), photos: [{ slot: 'main', role: null, name: 'a.jpg' }], attempts: [], id: 'd1' })
    expect(readDraft('t1')!.photos).toHaveLength(1)
    expect(writeDraft('t1', { values: emptyGuided(), photos: [], attempts: [], id: 'd1' })).toBeNull()
    expect(localStorage.getItem(draftKey('t1')!)).toBeNull()
  })

  it('a broken record, or a browser that keeps nothing, is no draft and no crash', () => {
    for (const raw of ['{', '"x"', '{"values":{"sku":1},"savedAt":"x"}', '{"values":{"sku":"a"}}']) {
      localStorage.setItem(draftKey('t1')!, raw)
      expect(readDraft('t1')).toBeNull()
    }
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    expect(writeDraft('t1', { values: FULL, photos: [], attempts: [], id: 'd1' })).toBeNull()
    full.mockRestore()
  })
})

describe('the unfinished save', () => {
  const photo = { slot: 'secondary' as const, role: null, name: 'one.jpg' }

  it('is nothing to go on with once nothing is left, and gone with the next product', () => {
    writeUnfinished('t1', save)
    changeUnfinished('t1', 'p1', () => ({ writes: [] }))
    expect(readUnfinished('t1')).toBeNull()
    writeUnfinished('t1', other)
    expect(changeUnfinished('t1', 'p1', () => ({ photos: [photo] }))).toBeNull()
  })

  it('a change touches only its own fields of what is stored now, and only that product', () => {
    writeUnfinished('t1', { ...save, sizes })
    writeUnfinished('t1', other)
    dropSizesLeft('t1', 'p1')
    expect(changeUnfinished('t1', 'p1', () => ({ photos: [photo] }))).toEqual({ ...save, photos: [photo] })
    expect(readUnfinished('t1', 'p1')).toEqual({ ...save, photos: [photo] })
    expect(readUnfinished('t1')).toEqual(other)
    expect(changeUnfinished('t1', 'p3', () => ({ photos: [photo] }))).toBeNull()
    expect(changeUnfinished('t2', 'p1', () => ({ photos: [photo] }))).toBeNull()
  })

  it('a product that was let go takes no change and is not gone on with; only its sizes wait', () => {
    writeUnfinished('t1', { ...save, sizes, photos: [photo] })
    letGoUnfinished('t1', 'p1')
    expect(changeUnfinished('t1', 'p1', () => ({ photos: [photo], sizes: null }))).toBeNull()
    expect(readUnfinished('t1')).toBeNull()
    const left = readUnfinished('t1', 'p1')!
    expect(left).toEqual({ ...save, values: left.values, sizes, photos: [], writes: [], letGo: true })
    // The page for sizes has added them.
    dropSizesLeft('t1', 'p1')
    expect(localStorage.getItem(unfinishedKey('t1')!)).toBeNull()
  })

  it('let go, it keeps the sizes and their barcodes, and no price or maker', () => {
    const ticked = { picked: ['M'], barcodes: { M: '8901234567894' }, again: [] }
    writeUnfinished('t1', { ...save, sizes, values: { ...FULL, sizes: ticked } })
    letGoUnfinished('t1', 'p1')
    const { values } = readUnfinished('t1', 'p1')!
    expect(values).toEqual({ ...emptyGuided(), sku: FULL.sku, title: FULL.title, category: FULL.category, productType: FULL.productType, sizes: ticked, barcode: { ...FULL.barcode, value: '' } })
    const stored = localStorage.getItem(unfinishedKey('t1')!)!
    for (const secret of [FULL.mrp, FULL.sellingPrice, 'Asha Textiles']) expect(stored).not.toContain(secret)
  })

  it('let go with no sizes, or with sizes left out on purpose, nothing stays', () => {
    for (const s of [null, { ...sizes, closed: true }]) {
      writeUnfinished('t1', { ...save, sizes: s })
      letGoUnfinished('t1', 'p1')
      expect(localStorage.getItem(unfinishedKey('t1')!)).toBeNull()
    }
  })
})

describe('who it is kept for', () => {
  const draft = { values: FULL, photos: [], attempts: [], id: 'd1' }

  it('the next person of the same brand finds nothing, and the first finds it again', () => {
    writeDraft('t1', draft)
    writeUnfinished('t1', { ...save, sizes })
    signInAs('t1', 'u2')
    expect([readDraft('t1'), readUnfinished('t1'), readUnfinished('t1', 'p1')]).toEqual([null, null, null])
    signInAs('t1', 'u1')
    expect(readDraft('t1')?.values.title).toBe(FULL.title)
    expect(readUnfinished('t1')?.product.id).toBe('p1')
  })

  it('a form that closes late writes for its own person after the session ran out, and not at all after a sign-out or for someone else', () => {
    clearSession('expired')
    expect(writeDraft('t1', draft, 'u1')).not.toBeNull()
    localStorage.clear()
    for (const end of ['logout', 'remote-logout', 'password-changed'] as const) {
      signInAs('t1')
      localStorage.clear()
      clearSession(end)
      expect(writeDraft('t1', draft, 'u1')).toBeNull()
      writeUnfinished('t1', save, 'u1')
    }
    signInAs('t1', 'u2')
    writeDraft('t1', draft, 'u1')
    writeUnfinished('t1', save, 'u1')
    expect(Object.keys({ ...localStorage }).filter((k) => k.startsWith('la.'))).toEqual([])
  })

  it('a draft from before drafts named their person opens once, for who comes first', () => {
    const old = JSON.stringify({ values: FULL, savedAt: '2026-12-24T10:00:00.000Z' })
    localStorage.setItem('la.guided-draft.' + 't1', old)
    expect(readDraft('t1')?.values).toEqual(FULL)
    expect(localStorage.getItem('la.guided-draft.' + 't1')).toBeNull()
    signInAs('t1', 'u2')
    expect(readDraft('t1')).toBeNull()
  })

  it('a newer draft of this person is not lost to an old one', () => {
    writeDraft('t1', draft)
    localStorage.setItem('la.guided-draft.' + 't1', JSON.stringify({ values: { ...FULL, title: 'Old' }, savedAt: '2026-12-24T10:00:00.000Z' }))
    expect(readDraft('t1')?.values.title).toBe(FULL.title)
  })
})

describe('whose product has this SKU', () => {
  const now = Date.now()
  const at = (ms: number) => new Date(now + ms).toISOString()
  const product = (over = {}) => ({ id: 'p1', sku: 'KS-1', title: 'Cotton kurta set', category: 'tshirts' as string | null, product_type: null, created_at: at(0), ...over })
  const values = { ...emptyGuided(), sku: 'KS-1', title: 'Cotton kurta set', category: 'tshirts' }

  it('is this form’s own when the SKU was free just before the try, whatever this computer’s clock says', () => {
    const attempt = newAttempt(values, { id: null, wasFree: true })
    expect(madeBy(product({ created_at: at(-86_400_000) }), [attempt])).toBe(attempt)
  })

  it('is found with no type, also when Kuinn has set one since', () => {
    const attempt = newAttempt({ ...values, category: '', kuinnSuggests: true }, { id: null, wasFree: true })
    expect(madeBy(product({ category: null }), [attempt])).toBe(attempt)
    expect(madeBy(product(), [attempt])).toBe(attempt)
  })

  it('is certain by the id that was sent, even after the name was changed', () => {
    const attempt = newAttempt(values, { id: 'p1', wasFree: false })
    expect(madeBy(product({ title: 'Renamed', created_at: at(-86_400_000) }), [attempt])).toBe(attempt)
  })

  it('is someone else’s with another name, another type, or when it is older than the try', () => {
    const free = newAttempt(values, { id: null, wasFree: true })
    const unsure = newAttempt(values, { id: 'minted', wasFree: false })
    expect(madeBy(product({ title: 'Old kurta' }), [free])).toBeNull()
    expect(madeBy(product({ category: 'kurtas' }), [free])).toBeNull()
    expect(madeBy(product({ sku: 'KS-2' }), [free])).toBeNull()
    expect(madeBy(product({ created_at: at(-60_000) }), [unsure])).toBeNull()
    expect(madeBy(product({ created_at: at(1_000) }), [unsure])).toBe(unsure)
    expect(madeBy(product(), [])).toBeNull()
    const words = newAttempt({ ...values, category: OTHER_CLOTHING, productType: 'dupatta' }, { id: null, wasFree: true })
    expect(madeBy(product({ category: OTHER_CLOTHING, product_type: 'poncho' }), [words])).toBeNull()
  })

  it('knows what was changed after it was sent', () => {
    const attempt = newAttempt(values, { id: null, wasFree: true })
    expect(changedSince(attempt, values)).toBe(false)
    expect(changedSince(attempt, { ...values, mrp: '999' })).toBe(true)
  })
})
