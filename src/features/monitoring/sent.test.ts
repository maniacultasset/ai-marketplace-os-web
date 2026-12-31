import { describe, expect, it } from 'vitest'
import { priceAdvice, readSpan, rowAdvice, sentRow, sentView, type SentAnswer, type SentField } from './sent'
import { sentWords } from './changes'

const SENT = '2026-12-20T18:40:00Z'
const READ = '2026-12-24T04:00:00Z'
type Side = SentField['sent']
const side = (texts: string[] | null, at: string): Side => ({ state: texts === null ? 'not_known' : texts.length ? 'known' : 'none', texts: texts ?? [], cut: false, read_at: at })
const field = (name: string, result: string, sent: string[] | null, amazon: string[] | null, over: Partial<SentField> = {}): SentField => ({ field: name, label: name, kind: 'text', result, sent: side(sent, SENT), amazon: side(amazon, READ), can_resend: false, can_keep: false, ...over })
const same = (name: string, v = 'a') => field(name, 'same', [v], [v])
const item = (seller_sku: string, fields: SentField[], over: Partial<SentAnswer['items'] extends (infer T)[] | undefined ? T : never> = {}) => ({ seller_sku, read_at: READ, cut: false, fields, ...over })
const answer = (items: ReturnType<typeof item>[], over: Partial<SentAnswer> = {}): SentAnswer => ({ state: 'compared', sent_at: SENT, read_at: READ, alert_after: '2026-12-23T18:40:00Z', unsent_edits: false, items, ...over })
const view = (a: SentAnswer) => sentView(a, 'Amazon')
/** The groups as `[SKUs, field names]`. */
const names = (groups: ReturnType<typeof view>['differ']['groups']) => groups.map((g) => [g.skus.join(' '), g.rows.map((r) => r.label).join(' ')])

describe('sentView: the one line on top', () => {
  it.each<[string, SentAnswer, string, string]>([
    ['all the same', answer([item('A', [same('Title')])]), 'same', 'Everything Kuinn can compare is the same on Amazon.'],
    ['one different', answer([item('A', [same('Title'), field('Fabric', 'different', ['Cotton'], ['Silk'])])]), 'differ', '1 field is different on Amazon.'],
    ['one missing', answer([item('A', [field('Fabric', 'missing_on_amazon', ['Cotton'], [])])]), 'differ', '1 field is missing on Amazon.'],
    ['both', answer([item('A', [field('Fabric', 'different', ['Cotton'], ['Silk']), field('Title', 'different', ['a'], ['b']), field('Fit', 'missing_on_amazon', ['Slim'], [])])]), 'differ', '2 fields are different on Amazon and 1 is missing.'],
    ['one field on two sizes counts once', answer([item('A', [field('Fabric', 'different', ['Cotton'], ['Silk'])]), item('B', [field('Fabric', 'different', ['Cotton'], ['Wool'])])]), 'differ', '1 field is different on Amazon.'],
    ['a size not read yet', answer([item('A', [same('Title')]), item('B', [], { read_at: null })]), 'same', 'What Kuinn has read since the send is the same on Amazon.'],
    ['nothing that can be compared', answer([item('A', [field('Main image', 'not_known', null, ['https://img.test/a.jpg'], { kind: 'image' })])]), 'nothing', 'Kuinn read this listing, but found nothing it can compare.'],
    ['no field at all', answer([]), 'nothing', 'Kuinn read this listing, but found nothing it can compare.'],
    ['only what Amazon added', answer([item('A', [same('Title'), field('Pattern', 'only_on_amazon', [], ['Solid'])])]), 'same', 'Everything Kuinn can compare is the same on Amazon.'],
  ])('%s', (_name, a, kind, line) => {
    expect([view(a).kind, view(a).line]).toEqual([kind, line])
  })

  it('no size read since the send is still waiting', () => {
    expect(view(answer([item('A', [], { read_at: null })])).kind).toBe('waiting')
  })

  it.each(['not_sent', 'not_recorded', 'waiting', 'last_send_unfinished', 'not_available'])('%s has words of its own', (state) => {
    const v = view(answer([], { state }))
    expect(v.kind).toBe(state)
    expect(v.line.length).toBeGreaterThan(30)
    expect(new Set(['not_sent', 'not_recorded', 'waiting', 'last_send_unfinished', 'not_available'].map((s) => view(answer([], { state: s })).line)).size).toBe(5)
  })

  it('not found at the last look: an old comparison is not told, and a reason of its own stays', () => {
    const items = [item('A', [same('Title')]), item('B', [field('Fabric', 'different', ['Cotton'], ['Silk'])])]
    expect(sentView(answer(items), 'Flipkart', true)).toMatchObject({
      kind: 'gone',
      line: 'Kuinn did not find this listing, or one item of it, on Flipkart. Both sides show here once Kuinn finds and reads it again.',
    })
    expect(sentView(answer([], { state: 'waiting' }), 'Amazon', true).kind).toBe('waiting')
    expect(sentView(answer([], { state: 'not_available' }), 'Amazon', true).kind).toBe('not_available')
  })

  it('a state this build does not know reads as waiting', () => {
    expect(view(answer([], { state: 'later' })).kind).toBe('waiting')
  })

  it('names the marketplace of the listing', () => {
    const lines = ['compared', 'waiting', 'last_send_unfinished'].map((state) => sentView(answer([item('A', [same('Title')])], { state }), 'Flipkart').line)
    for (const l of lines) expect(l).toContain('Flipkart')
    expect(lines.join()).not.toContain('Amazon')
  })
})

describe('sentView: a difference the seller kept', () => {
  const KEPT = '2026-12-24T06:00:00Z'
  const fabric = field('Fabric', 'different', ['Cotton'], ['Silk'], { kept_at: KEPT })

  it('is no difference to solve, and is not told as the same', () => {
    const v = view(answer([item('A', [same('Title'), fabric])]))
    expect([v.kind, v.line]).toEqual(['kept', 'You kept what Amazon has for 1 field. Everything else Kuinn can compare is the same.'])
    expect(names(v.kept.groups)).toEqual([['A', 'Fabric']])
    expect(v.differ.fields).toBe(0)
    expect(v.clean).toEqual([])
    expect(view(answer([item('A', [fabric])])).line).toBe('You kept what Amazon has for 1 field.')
    expect(view(answer([item('A', [same('Title'), fabric]), item('B', [], { read_at: null })])).line).toBe('You kept what Amazon has for 1 field. The rest of what Kuinn has read since the send is the same.')
  })

  it('another difference beside it is still told', () => {
    const v = view(answer([item('A', [fabric, field('Title', 'different', ['a'], ['b'])])]))
    expect([v.kind, v.line, v.kept.fields]).toEqual(['differ', '1 field is different on Amazon.', 1])
  })

  it('a time without a difference means nothing', () => {
    expect(view(answer([item('A', [{ ...same('Title'), kept_at: KEPT }])])).kind).toBe('same')
  })
})

describe('sentView: your version is going out again', () => {
  it('waits for the marketplace, whatever the last send says', () => {
    for (const state of ['waiting', 'last_send_unfinished']) {
      const v = view(answer([], { state, resend: { state: 'sending', listing_version_id: 'v2' } }))
      expect([v.kind, v.line]).toEqual(['sending', 'Waiting for Amazon. Your version is going out again. Kuinn reads the listing after that and shows both sides here.'])
    }
  })
})

describe('sentView: the groups', () => {
  it('a listing of one item has one group, the differences apart from the rest', () => {
    const v = view(answer([item('A', [same('Title'), field('Fabric', 'different', ['Cotton'], ['Silk']), field('Pattern', 'only_on_amazon', [], ['Solid']), field('Size', 'later', ['M'], ['M'])])]))
    expect(names(v.differ.groups)).toEqual([['A', 'Fabric']])
    expect(names(v.same.groups)).toEqual([['A', 'Title']])
    expect(names(v.only.groups)).toEqual([['A', 'Pattern']])
    // A result this build does not know is no difference.
    expect(names(v.unsure.groups)).toEqual([['A', 'Size']])
    expect(v.several).toBe(false)
  })

  it('tells a difference that several items share once, and what is of one item under it', () => {
    const text = field('Description', 'different', ['Soft'], ['Hard'])
    const v = view(answer([item('L', [field('Title', 'different', ['Kurta L'], ['L']), text]), item('M', [field('Title', 'different', ['Kurta M'], ['M']), text]), item('S', [text])]))
    expect(names(v.differ.groups)).toEqual([['L M S', 'Description'], ['L', 'Title'], ['M', 'Title']])
    expect(v.differ.groups.map((g) => g.all)).toEqual([true, false, false])
    expect(v.several).toBe(true)
  })

  it('the time of a read does not split a group', () => {
    const f = (at: string) => ({ ...field('Fabric', 'different', ['Cotton'], ['Silk']), amazon: side(['Silk'], at) })
    expect(names(view(answer([item('A', [f(READ)]), item('B', [f('2026-12-24T04:03:00Z')])])).differ.groups)).toEqual([['A B', 'Fabric']])
  })

  it('names the items with no difference, and the ones not read, apart', () => {
    const v = view(answer([item('A', [field('Fabric', 'different', ['Cotton'], ['Silk'])]), item('B', [same('Fabric')]), item('C', [], { read_at: null }), item('D', [])]))
    expect(v.clean).toEqual(['B'])
    expect(v.unread).toEqual(['C'])
    // The group is not "all": one item was not read.
    expect(v.differ.groups[0]!.all).toBe(false)
  })

  it('two details with the same name stay two', () => {
    const v = view(answer([item('A', [field('attributes.x', 'different', ['1'], ['2'], { label: 'Product detail' }), field('attributes.y', 'different', ['1'], ['2'], { label: 'Product detail' })])]))
    expect(v.differ.groups[0]!.rows).toHaveLength(2)
    expect(v.line).toBe('2 fields are different on Amazon.')
  })
})

describe('sentRow', () => {
  const words = sentWords('Amazon')
  const row = (f: SentField) => sentRow(f, answer([]), words).view

  it('says it when the same value is written in another way, never that it is different', () => {
    expect(row(field('Weight', 'same', ['200 grams'], ['0.2 kilograms'])).note).toBe('Written in another way, but Amazon has what you sent.')
    expect(row(same('Title')).note).toBeNull()
  })

  it('marks the entries of a list only when the server says that it is different', () => {
    const bullets = (result: string) => field('Bullet points', result, ['Soft cotton', 'Machine wash'], ['SOFT  cotton', 'Hand wash'], { kind: 'list' })
    expect(row(bullets('different')).before.entries.map((e) => e.mark)).toEqual([null, 'Not on Amazon'])
    expect(row(bullets('different')).after.entries.map((e) => e.mark)).toEqual([null, 'Not sent'])
    expect(row(bullets('same')).before.entries.map((e) => e.mark)).toEqual([null, null])
    expect(row(bullets('not_known')).note).toBeNull()
  })

  it('reads an HTML entity and a letter nobody can see as the server does', () => {
    const marks = (sent: string, amazon: string) => {
      const v = row(field('Bullet points', 'different', [sent, 'Machine wash'], [amazon, 'Hand wash'], { kind: 'list' }))
      return [v.before.entries[0]!.mark, v.after.entries[0]!.mark]
    }
    expect(marks('Soft & light', 'Soft &amp; light')).toEqual([null, null])
    expect(marks('It’s 5" wide', 'It&#39;s 5&quot; wide')).toEqual([null, null])
    expect(marks('Soft cotton', 'Soft&nbsp;cotton')).toEqual([null, null])
    expect(marks('Soft cotton', '&lt;b&gt;Soft&lt;/b&gt; cotton')).toEqual([null, null])
    expect(marks('Soft cotton', 'So\u200bft\u00ad cotton\ufeff')).toEqual([null, null])
    expect(marks('Soft & light', 'Soft &unknown; light')).toEqual(['Not on Amazon', 'Not sent'])
  })

  it('a photo is a photo though its address is not kept, and its place there can be empty', () => {
    const v = row(field('Main image', 'missing_on_amazon', null, [], { kind: 'image' }))
    expect([v.before.words, v.after.words, v.note]).toEqual(['A photo', 'Not there', null])
  })

  it('what only the marketplace has was not sent', () => {
    expect(row(field('Pattern', 'only_on_amazon', [], ['Solid'])).before.words).toBe('Not sent')
  })
})

describe('rowAdvice', () => {
  const price = (result: string, sent: string[] | null, amazon: string[] | null, over: Partial<SentField> = {}) => field('Price', result, sent, amazon, { field: 'facts.selling_price', ...over })
  const said = (f: SentField, now: string, a = answer([])) => rowAdvice(f, a, 'Amazon', true, new Date(now))

  it('waits for the time the marketplace needs, from the day the price itself went out', () => {
    const f = price('different', ['499'], ['399'])
    expect(said(f, '2026-12-23T18:39:00Z')).toBeNull()
    expect(said(f, '2026-12-23T18:41:00Z')).toBe('Amazon has another price. Kuinn leaves it as it is. To change it, use Seller Central.')
  })

  it('never says another price when there is none, or of one the seller kept', () => {
    expect(said(price('missing_on_amazon', ['499'], []), '2026-12-28T00:00:00Z')).toBe('Amazon has no price now. Set it in Seller Central.')
    expect(said(price('different', ['499'], ['399'], { kept_at: READ }), '2026-12-28T00:00:00Z')).toBeNull()
  })

  it('while a change waits, it does not say that the price is left alone: the change can hold a new one', () => {
    const waits = answer([], { unsent_edits: true })
    const words = (name: string) => `Amazon has another ${name}. You have a change in Kuinn that is not sent yet. If it has a new ${name}, Amazon gets that one when the change is sent. If not, change the ${name} in Seller Central.`
    expect(said(price('different', ['499'], ['399']), '2026-12-28T00:00:00Z', waits)).toBe(words('price'))
    expect(said(price('different', ['999'], ['899'], { field: 'facts.mrp' }), '2026-12-28T00:00:00Z', waits)).toBe(words('MRP'))
    expect(priceAdvice(answer([item('A', [price('different', ['499'], ['399'])])], { unsent_edits: true }), 'Amazon')).toBe(words('price'))
  })
})

describe('readSpan', () => {
  const now = new Date('2026-12-28T10:00:00Z')
  it('is one time for reads close together, and both ends for reads far apart', () => {
    expect(readSpan(answer([item('A', []), item('B', [], { read_at: '2026-12-24T04:10:00Z' })], { read_at: '2026-12-24T04:10:00Z' }), now)).toBe('24 Dec, 09:40')
    expect(readSpan(answer([item('A', []), item('B', [], { read_at: '2026-12-22T04:00:00Z' })]), now)).toBe('between 22 Dec, 09:30 and 24 Dec, 09:30')
    expect(readSpan(answer([], { read_at: null }), now)).toBeNull()
  })
})
