import { describe, expect, it } from 'vitest'
import { changeView, FOLD_CHARS, readTime, safeImage, type MonitoringChange } from './changes'

const T1 = '2026-12-21T18:40:00Z'
const T2 = '2026-12-23T18:42:11Z'
type Side = MonitoringChange['before']
const side = (texts: string[], over: Partial<Side> = {}): Side => ({ state: texts.length ? 'known' : 'none', texts, cut: false, read_at: T1, ...over })
const change = (kind: string, before: Side, after: Side): MonitoringChange => ({ field: 'content.title', label: 'Title', kind, before, after: { ...after, read_at: after.read_at === T1 ? T2 : after.read_at } })
const unknown = (over: Partial<Side> = {}): Side => ({ state: 'not_known', texts: [], cut: false, read_at: null, ...over })

describe('changeView', () => {
  it('gives both texts as they are, with no note when they differ', () => {
    const v = changeView(change('text', side(['Cotton kurta']), side(['Kurta'])))
    expect(v.before.entries).toEqual([{ text: 'Cotton kurta', mark: null }])
    expect(v.after.entries).toEqual([{ text: 'Kurta', mark: null }])
    expect(v.note).toBeNull()
    expect(v.foldable).toBe(false)
  })

  it('a removed value is no longer there, and one that never was is no value', () => {
    expect(changeView(change('text', side(['Red']), side([]))).after.words).toBe('No longer there')
    expect(changeView(change('text', side([]), side(['Red']))).before.words).toBe('No value')
    // What was there before is not known, so nothing says that it was removed.
    expect(changeView(change('text', unknown(), side([]))).after.words).toBe('No value')
  })

  it('an unknown value, an unknown state and a known value with no text all read as not known', () => {
    for (const s of [unknown(), unknown({ state: 'later' }), side([], { state: 'known' }), side(['  '], { state: 'known' })]) {
      const v = changeView(change('text', s, side(['Red'])))
      expect(v.before.words).toBe('Not known')
      expect(v.before.entries).toEqual([])
      expect(v.note).toBeNull()
    }
  })

  it('says it when neither value can be shown', () => {
    expect(changeView(change('text', unknown({ read_at: T1 }), unknown({ read_at: T2 }))).note).toBe('Kuinn saw a change here but cannot show the values.')
  })

  it('two values that look the same are never left without a word', () => {
    const cut = { cut: true }
    const hidden = 'What you see here is the same. The rest is cut, so the change is not shown.'
    expect(changeView(change('text', side(['a'], cut), side(['a'], cut))).note).toBe(hidden)
    expect(changeView(change('text', side(['a'], cut), side(['a']))).note).toBe(hidden)
    expect(changeView(change('text', side(['a'], cut), side(['b'], cut))).note).toBeNull()
    expect(changeView(change('text', side(['a b']), side(['a  b\n']))).note).toBe('Only spaces or line breaks are different.')
    expect(changeView(change('text', side(['a']), side(['a']))).note).toBe('These two look the same. Kuinn cannot show what is different.')
  })

  it('names the entries of a list that were removed or added, a repeated one by its count', () => {
    const v = changeView(change('list', side(['Soft', 'Soft', 'Blue']), side(['Soft', 'Blue', 'Machine wash'])))
    expect(v.before.entries.map((e) => e.mark)).toEqual([null, 'Removed', null])
    expect(v.after.entries.map((e) => e.mark)).toEqual([null, null, 'Added'])
  })

  it('a list in another order says only that', () => {
    const v = changeView(change('list', side(['A', 'B']), side(['B', 'A'])))
    expect(v.note).toBe('Only the order is different.')
    expect([...v.before.entries, ...v.after.entries].every((e) => e.mark === null)).toBe(true)
  })

  it('claims no added or removed entry it cannot know', () => {
    const none = (v: ReturnType<typeof changeView>) => [...v.before.entries, ...v.after.entries].every((e) => e.mark === null)
    // A cut list can hold the entry further on. An image can have a new address and be the same photo.
    expect(none(changeView(change('list', side(['A'], { cut: true }), side(['A', 'B']))))).toBe(true)
    expect(none(changeView(change('list', side(['A']), side(['B'], { cut: true }))))).toBe(true)
    expect(none(changeView(change('list', unknown(), side(['B']))))).toBe(true)
    expect(none(changeView(change('image', side(['https://a.test/1.jpg']), side(['https://b.test/1.jpg']))))).toBe(true)
    expect(none(changeView(change('text', side(['A']), side(['B']))))).toBe(true)
  })

  it('an unknown kind is text', () => {
    expect(changeView(change('video', side(['a']), side(['b']))).kind).toBe('text')
  })

  describe('long values', () => {
    const long = 'word '.repeat(300).trim()
    it('shows the first part of a long text and all of it on request', () => {
      const v = changeView(change('text', side([`Old ${long}`]), side(['New'])))
      expect(v.foldable).toBe(true)
      const [short] = v.before.short
      expect(short!.text.length).toBeLessThanOrEqual(FOLD_CHARS + 1)
      expect(short!.text.endsWith('…')).toBe(true)
      expect(v.before.entries[0]!.text).toBe(`Old ${long}`)
      expect(v.after.short).toEqual(v.after.entries)
      expect(v.foldNote).toBeNull()
    })
    it('says that the change is further on when the first parts are the same', () => {
      expect(changeView(change('text', side([`${long} old`]), side([`${long} new`]))).foldNote).toBe('The first part is the same. Show more to see the change.')
      // Nothing more to see there: only the note about the cut value is true.
      const v = changeView(change('text', side([long], { cut: true }), side([long], { cut: true })))
      expect(v.foldNote).toBeNull()
      expect(v.note).toContain('The rest is cut')
    })
    it('never cuts a letter pair in half, and keeps whole entries of a long list', () => {
      const v = changeView(change('text', side(['x' + '😀'.repeat(FOLD_CHARS)]), side(['y'])))
      expect(v.before.short[0]!.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
      const list = changeView(change('list', side(Array.from({ length: 20 }, (_, i) => `Entry ${i}`)), side(['Entry 0'])))
      expect(list.foldable).toBe(true)
      expect(list.before.short.every((e) => /^Entry \d+$/.test(e.text))).toBe(true)
    })
    it('images are never folded', () => {
      expect(changeView(change('image', side([`https://a.test/${'a'.repeat(900)}`]), side([]))).foldable).toBe(false)
    })
  })
})

describe('readTime', () => {
  const now = new Date('2027-01-02T06:00:00Z')
  it('names the day, and the year when it is another one', () => {
    expect(readTime('2027-01-01T06:30:00Z', now)).toBe('Read 1 Jan, 12:00')
    expect(readTime('2027-01-02T05:00:00Z', now)).toBe('Read today, 10:30')
    expect(readTime(T1, now)).toBe('Read 22 Dec 2026, 00:10')
  })
  it('says that a time is not known', () => {
    expect(readTime(null, now)).toBe('Read time not known')
    expect(readTime(undefined, now)).toBe('Read time not known')
    expect(readTime('soon', now)).toBe('Read time not known')
  })
})

describe('safeImage', () => {
  it('takes only an https address', () => {
    expect(safeImage('https://img.test/a.jpg')).toBe('https://img.test/a.jpg')
    for (const bad of ['http://img.test/a.jpg', 'javascript:alert(1)', 'data:image/svg+xml,<svg/>', '//img.test/a.jpg', 'a.jpg', '', 'https://']) expect(safeImage(bad)).toBeNull()
  })
})
