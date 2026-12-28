import { describe, expect, it } from 'vitest'
import { ACCEPTED_COLOURS } from '@/test/accepted-colours'
import { coloursFor } from './colours'
import { clashWords, matchFailed, matchMayCome, nameAgainstColour, oneColourIn, openClash, openClashes, photosSettled, sameClash, storedClash } from './photo-clash'

const match = (over: object = {}) => ({ status: 'mismatch', colour: 'Magenta', product_match: 0.9, colour_match: 0.05, seen_colour: 'blue', reason: 'The photo shows blue jeans.', question: null, checked_at: '2026-12-28T10:00:00Z', kept: false, ...over })
const photo = (over: object = {}) => ({ image_id: 'i1', slot: 'main', role: null, colourway_id: null, compliance_status: 'passed', photo_match: match(), ...over })
const product = (photos: object[], over: object = {}) => ({ image_details: photos, attributes: { color: 'Magenta' }, colourways: [], parent_product_id: null, ...over }) as never

describe('the one colour in a text', () => {
  it.each([
    ['Blue jeans', 'Blue'],
    ['navy-blue kurta', 'Navy Blue'],
    ['Navy chinos', 'Navy Blue'],
    ['OFF_WHITE shirt', 'Off White'],
    ['light blue', 'Blue'],
    ['Blue on blue', 'Blue'],
    ['gray', 'Grey'],
    ['Red and Blue shirt', null],
    ['Tired kurta', null],
    ['Goldenrod top', null],
    ['Cotton kurta', null],
    ['', null],
    [null, null],
  ])('%s: %s', (text, colour) => {
    expect(oneColourIn(text)).toBe(colour)
  })

  it('knows every colour Kuinn offers', () => {
    const offered = new Set(Object.keys(ACCEPTED_COLOURS.amazon).flatMap((c) => [...coloursFor(c)]))
    expect([...offered].filter((c) => oneColourIn(c) !== c)).toEqual([])
  })
})

describe('the name against the Colour answer, with no photo', () => {
  it('says so when both hold one colour of another kind', () => {
    expect(nameAgainstColour('Blue slim jeans', 'Magenta')).toBe('The name says Blue. Colour says Magenta.')
  })
  it.each([
    ['Navy chinos', 'Blue'],
    ['Blue jeans', 'blue'],
    ['Teal kurta', 'Green'],
    ['Red kurta', 'Multicolour'],
    ['Red and blue shirt', 'Magenta'],
    ['Jeans', 'Magenta'],
    ['Blue jeans', ''],
    ['Blue jeans', 'Ocean Mist'],
  ])('says nothing for %s with %s', (name, colour) => {
    expect(nameAgainstColour(name, colour)).toBeNull()
  })
})

describe('which photo stops the writing', () => {
  it('a front photo of another colour does, also when it failed the image rules', () => {
    expect(openClash(product([photo({ compliance_status: 'failed' })]))).toMatchObject({ imageId: 'i1', about: 'colour', typed: 'Magenta', seen: 'blue', changeTo: 'Blue', photo: 'Front' })
  })

  it('a kept one, a match, an unsure one, one that runs or that failed does not', () => {
    for (const m of [match({ kept: true }), match({ status: 'match' }), match({ status: 'unsure' }), match({ status: 'checking' }), match({ status: 'failed' }), null]) expect(openClash(product([photo({ photo_match: m })]))).toBeNull()
    expect(openClash(null)).toBeNull()
  })

  it('a wrong back beside a right front does not; with no front it does', () => {
    const back = photo({ image_id: 'i2', slot: 'secondary', role: 'back' })
    expect(openClash(product([photo({ photo_match: match({ status: 'match' }) }), back]))).toBeNull()
    expect(openClash(product([back]))?.imageId).toBe('i2')
    expect(openClash(product([photo({ slot: 'size_chart' })]))).toBeNull()
  })

  it('each colour has its own front, and its colour is not changed by the Colour answer', () => {
    const found = openClashes(product([photo({ photo_match: match({ status: 'match' }) }), photo({ image_id: 'i2', colourway_id: 'c2' }), photo({ image_id: 'i3', colourway_id: 'c3' })], { colourways: [{ id: 'c2' }, { id: 'c3' }] }))
    expect(found.map((c) => [c.imageId, c.changeTo])).toEqual([['i2', null], ['i3', null]])
  })
})

describe('the one press to change the colour', () => {
  const seen = (seen_colour: string, category?: string) => openClash(product([photo({ photo_match: match({ seen_colour }) })], { category }))
  it('gives a colour Kuinn offers for the category', () => {
    expect(seen('navy', 'jeans')?.changeTo).toBe('Navy Blue')
    expect(seen('sky blue', 'other_clothing')?.changeTo).toBe('Sky Blue')
  })
  it.each([
    ['sky blue', 'jeans'],
    ['turquoise', 'tshirts'],
    ['navy', 'home_decor_lamps'],
    ['navy', undefined],
  ])('gives none for %s in %s, which a marketplace may refuse: the seller opens the details', (colour, category) => {
    const clash = seen(colour, category)
    expect(clash).toMatchObject({ about: 'colour', seen: colour, changeTo: null, field: 'color' })
    expect(clashWords(clash!).change).toBeNull()
  })
})

describe('the colour came from the name, and the name was changed', () => {
  // No Colour answer, so the server checked the one colour of the name, in its own spelling.
  const named = (title: string | undefined, m: object = {}, over: object = {}) => product([photo({ photo_match: match({ colour: 'blue', seen_colour: 'magenta', ...m }) })], { attributes: {}, title, ...over })

  it.each(['Magenta slim jeans', 'Slim jeans', 'Blue and magenta jeans', 'Navy blue jeans'])('asks nothing for "%s": the server checks the photo again', (title) => {
    expect(openClashes(named(title))).toEqual([])
    // Also when the photo may show another product: that check was made with the old colour too.
    expect(openClash(named(title, { product_match: 0.1 }))).toBeNull()
    // The check is still on the product, for a server that refuses all the same.
    expect(storedClash(named(title))).toMatchObject({ imageId: 'i1', typed: 'blue', field: 'title' })
  })

  it.each(['Blue slim jeans', 'BLUE-washed jeans', 'Blue multi pocket jeans', 'Light blue/blue jeans', undefined])('still asks for "%s": it is the same colour', (title) => {
    expect(openClash(named(title))).toMatchObject({ typed: 'blue', field: 'title' })
  })

  it('reads the name word by word, as the server does', () => {
    expect(openClash(named('Navy/blue jeans', { colour: 'navy blue' }))).not.toBeNull()
    expect(openClash(named('Multi-colour jeans', { colour: 'multicolour' }))).not.toBeNull()
  })

  it('still asks when the colour is not from the name', () => {
    expect(openClash(named('Slim jeans', {}, { attributes: { color: 'Blue' } }))).not.toBeNull()
    expect(openClash(named('Slim jeans', {}, { attributes: { color: 'Blue' }, parent_product_id: 'p0' }))).not.toBeNull()
    expect(openClash(named('Slim jeans', {}, { colourways: [{ id: 'c2' }] }))).not.toBeNull()
    expect(openClash(named('Trousers', { colour: null, product_match: 0.1 }))).not.toBeNull()
    expect(openClash(named('Slim jeans', { colour: 'Ocean Mist' }))).not.toBeNull()
  })
})

describe('what is asked', () => {
  const ask = (m: object, over: object = {}) => clashWords(openClash(product([photo({ photo_match: match(m) })], over))!)

  it('about the colour', () => {
    expect(ask({})).toEqual({ title: 'Your photo looks blue. You wrote Magenta.', detail: null, keep: 'Keep Magenta', change: 'Change colour to Blue' })
    expect(ask({ seen_colour: 'light blue denim' }).change).toBe('Change colour to Blue')
  })

  it('offers no colour that the photo does not say clearly', () => {
    expect(ask({ seen_colour: 'blue and white' }).change).toBeNull()
    expect(ask({ seen_colour: 'patterned' }).change).toBeNull()
    expect(ask({ seen_colour: null })).toMatchObject({ title: 'Your photo may be another colour. You wrote Magenta.', change: null })
  })

  it('offers no change when the colour checked is not the product’s own Colour', () => {
    // From the name, with no Colour answer.
    expect(ask({}, { attributes: {} }).change).toBeNull()
    // Read from the photo and not confirmed, so the name was used.
    expect(ask({}, { attributes: { color: 'Blue' } }).change).toBeNull()
    expect(ask({}, { parent_product_id: 'p0' }).change).toBeNull()
  })

  it('about the product first, also when the colour is wrong too, so keeping the colour never keeps another product', () => {
    const words = { title: 'This photo may not show your product.', detail: 'The photo shows blue jeans.', keep: 'Keep this photo', change: null }
    expect(ask({ product_match: 0.1, colour_match: 0.9 })).toEqual(words)
    expect(ask({ product_match: 0.1, colour_match: 0.05 })).toEqual(words)
    expect(ask({ product_match: 0.1, colour_match: null, colour: null })).toEqual(words)
    expect(ask({ reason: null, product_match: 0.1 }).detail).toBeNull()
  })

  it('a later check, or other words, is another question', () => {
    const at = (m: object) => openClash(product([photo({ photo_match: match(m) })]))!
    expect(sameClash(at({}), at({}))).toBe(true)
    expect(sameClash(at({}), at({ colour: 'Red' }))).toBe(false)
    expect(sameClash(at({}), at({ checked_at: '2026-12-28T11:00:00Z' }))).toBe(false)
  })
})

describe('waiting for the checks', () => {
  it('is over when no upload check and no match of a front runs', () => {
    expect(photosSettled({ image_details: [] })).toBe(false)
    expect(photosSettled(product([photo({ compliance_status: 'pending', photo_match: null })]))).toBe(false)
    expect(photosSettled(product([photo({ photo_match: match({ status: 'checking' }) })]))).toBe(false)
    expect(photosSettled(product([photo(), photo({ slot: 'secondary', photo_match: match({ status: 'checking' }) })]))).toBe(true)
  })
  it('knows a match that may still come, and one that failed', () => {
    expect(matchMayCome(product([photo({ photo_match: null })]))).toBe(true)
    expect(matchMayCome(product([photo()]))).toBe(false)
    expect(matchFailed(product([photo({ photo_match: match({ status: 'failed' }) })]))).toBe(true)
    expect(matchFailed(product([photo()]))).toBe(false)
  })
})
