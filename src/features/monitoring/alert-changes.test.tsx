/**
 * What changed, on the two pages that open one alert: /monitoring and the issue page. Against the
 * real client and a fake fetch. The second half is one test per line of the client's list (title,
 * description, attributes, images, category, brand and identifiers), with the names and paths the
 * backend sends (services/alert_changes.py, adapters/amazon/fields.py).
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, hash }: { children: ReactNode; to?: string; hash?: string }) => <a href={`${to}${hash ? `#${hash}` : ''}`}>{children}</a>,
  useNavigate: () => vi.fn(),
}))

const { AlertsPage } = await import('./alerts-page')
const { IssueDetailPage } = await import('../home-inbox/issue-detail-page')

type Alert = Schema<'MonitoringAlertOut'>
type Change = Schema<'MonitoringChangeOut'>
const T1 = '2026-12-21T06:40:00Z'
const T2 = '2026-12-23T06:42:00Z'
const MESSAGE = 'This listing changed on Amazon, and the change did not come from Kuinn.'
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })

const value = (texts: string[], at: string, over: Partial<Change['before']> = {}): Change['before'] => ({ state: texts.length ? 'known' : 'none', texts, cut: false, read_at: at, ...over })
const change = (field: string, label: string, kind: string, before: string[], after: string[]): Change => ({ field, label, kind, before: value(before, T1), after: value(after, T2) })
const alert = (over: Partial<Alert> = {}): Alert => ({
  id: 'a1', listing_id: 'l1', marketplace: 'amazon', source: 'monitor', error_code: 'CONTENT_DRIFT', severity: 'warning', field_path: 'attributes', message: MESSAGE, occurrences: 1,
  first_seen_at: T2, last_seen_at: T2, status: 'open', lifecycle: 'open', reraised: false, created_at: T2, seller_sku: 'KURTA-01', kind: 'changed', ...over,
})

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

type Place = 'monitoring' | 'issue'
function open(place: Place, answer: Alert | Handler | Handler[], row: Partial<Alert> = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const issue = { ...alert(row), changes: undefined, error_class: 'content_error', retry_class: 'ai_correct' }
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, monitoring_enabled: true } }, { ETag: 'W/"1"' }),
    'GET /marketplaces/accounts': () => json(200, page([])),
    // As the backend lists it: a row of the list never has the values.
    'GET /monitoring/alerts': () => json(200, page([alert({ ...row, changes: null, changes_cut: null })])),
    'GET /monitoring/alerts/a1': typeof answer === 'object' && !Array.isArray(answer) ? () => json(200, answer) : answer,
    'GET /issues': (c) => json(200, page(c.query.includes('status=open') ? [issue] : [])),
    'GET /listings/l1': () => json(200, { id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'published', marketplace_state: 'live', created_at: T1, updated_at: T1 }, { ETag: 'W/"1"' }),
    'GET /listings/l1/submissions': () => json(200, page([])),
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'K1', title: 'Kurta set' }, { ETag: 'W/"1"' }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{place === 'monitoring' ? <AlertsPage search={{ alert: 'a1' }} onSearch={() => {}} /> : <IssueDetailPage issueId="a1" listingId="l1" />}</TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...api, user: userEvent.setup() }
}
const card = (place: Place) => screen.findByTestId(place === 'monitoring' ? 'alert-detail' : 'issue-card')
const PLACES: Place[] = ['monitoring', 'issue']

/** The one changed field with this very name, as its label, its value before and its value now. */
async function field(name: string) {
  const row = await screen.findByRole('listitem', { name })
  expect(within(row).getByRole('heading').textContent).toBe(name)
  const [before, after] = within(row).getAllByRole('definition')
  return { row, before: before!, after: after!, names: within(row).getAllByRole('term').map((t) => t.textContent) }
}

describe.each(PLACES)('what changed, on the %s page', (place) => {
  it('shows a field with both values and the time of both reads', async () => {
    open(place, alert({ changes: [change('content.title', 'Title', 'text', ['Cotton kurta'], ['Kurta'])] }))
    const title = await field('Title')
    // The year shows once it is another one than today's.
    expect(title.names).toEqual([expect.stringMatching(/^Before · Read 21 Dec( 2026)?, 12:10$/), expect.stringMatching(/^Now · Read 23 Dec( 2026)?, 12:12$/)])
    expect([title.before.textContent, title.after.textContent]).toEqual(['Cotton kurta', 'Kurta'])
  })

  it.each([
    ['no such field in the answer', {}],
    ['null, as in a list', { changes: null, changes_cut: null }],
    ['no change at all', { changes: [] }],
  ])('stays as it was with %s', async (_name, over) => {
    const { calls } = open(place, alert(over))
    await waitFor(() => expect(calls.some((c) => c.path === '/monitoring/alerts/a1')).toBe(true))
    const box = await card(place)
    await waitFor(() => expect(screen.queryByText('Loading what changed…')).toBeNull())
    expect(screen.queryByText('What changed')).toBeNull()
    expect(box.textContent).toContain('Attributes')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('adds no visible part while the values load', async () => {
    let answer!: (r: Response) => void
    const { calls } = open(place, () => new Promise<Response>((r) => (answer = r)))
    await waitFor(() => expect(calls.some((c) => c.path === '/monitoring/alerts/a1')).toBe(true))
    if (place === 'issue') {
      expect((await screen.findByText('Loading what changed…')).className).toBe('sr-only')
      expect(within(await card(place)).getByText('The whole listing · Attributes')).toBeTruthy()
    }
    expect(screen.queryByText('What changed')).toBeNull()
    answer(json(200, alert({ changes: [change('content.title', 'Title', 'text', ['Old'], ['New'])] })))
    expect((await field('Title')).after.textContent).toBe('New')
  })

  it('a failed read is an error with a way to try again, never an empty change', async () => {
    const { user } = open(place, [() => envelope(400, 'BAD_REQUEST'), () => json(200, alert({ changes: [change('content.title', 'Title', 'text', ['Old'], ['New'])] }))])
    const error = await screen.findByRole('alert')
    expect(error.textContent).toContain(place === 'monitoring' ? 'Couldn’t load this alert' : 'Couldn’t load what changed')
    expect(screen.queryByText('What changed')).toBeNull()
    await user.click(within(error).getByRole('button', { name: 'Try again' }))
    expect((await field('Title')).after.textContent).toBe('New')
  })

  it('a text with markup in it stays text', async () => {
    const markup = '<img src=x onerror=alert(1)><b>Bold</b>'
    open(place, alert({ changes: [change('content.description', 'Description', 'text', [markup], [])] }))
    const text = await field('Description')
    expect(text.before.textContent).toBe(markup)
    expect(text.row.querySelector('img')).toBeNull()
    expect(text.after.textContent).toBe('No longer there')
  })
})

describe('what changed', () => {
  it('says that a value is not known, and that a value is cut', async () => {
    const c = change('content.description', 'Description', 'text', ['Soft'], ['Soft'])
    open('monitoring', alert({ changes: [{ ...c, before: { state: 'not_known', cut: false, read_at: null } }, { ...c, label: 'Search terms', before: { ...c.before, cut: true }, after: { ...c.after, cut: true } }] }))
    const unknown = await field('Description')
    expect(unknown.before.textContent).toBe('Not known')
    expect(unknown.names[0]).toBe('Before · Read time not known')
    const cut = await field('Search terms')
    expect(cut.before.textContent).toBe('SoftToo long to show in full. This is the first part.')
    expect(cut.row.textContent).toContain('What you see here is the same. The rest is cut, so the change is not shown.')
  })

  it('names the removed and the added entries of a list', async () => {
    open('monitoring', alert({ changes: [change('content.bullets', 'Bullet points', 'list', ['Soft cotton', 'Machine wash'], ['Soft cotton', 'Hand wash'])] }))
    const bullets = await field('Bullet points')
    const entries = (e: HTMLElement) => within(e).getAllByRole('listitem').map((l) => l.textContent)
    expect(entries(bullets.before)).toEqual(['Soft cotton', 'Removed: Machine wash'])
    expect(entries(bullets.after)).toEqual(['Soft cotton', 'Added: Hand wash'])
  })

  it('a closed alert does not say that the value is so now', async () => {
    open('monitoring', alert({ status: 'resolved', lifecycle: 'resolved', resolved_at: T2, changes: [change('content.title', 'Title', 'text', ['Old'], ['New'])] }))
    expect((await field('Title')).names[1]).toMatch(/^After · Read 23 Dec/)
  })

  it('shows three fields first, then the rest on request, and moves on to them', async () => {
    const changes = Array.from({ length: 20 }, (_, i) => change(`attributes.f${i}`, `Detail ${i + 1}`, 'text', ['a'], ['b']))
    const { user } = open('monitoring', alert({ changes, changes_cut: true }))
    await field('Detail 1')
    expect(screen.getAllByTestId('alert-change')).toHaveLength(3)
    expect(screen.getByTestId('changes-cut').textContent).toBe('More than 20 fields changed. Only the first 20 are here.')
    await user.click(screen.getByRole('button', { name: 'Show 17 more fields' }))
    expect(screen.getAllByTestId('alert-change')).toHaveLength(20)
    expect(document.activeElement?.textContent).toBe('Detail 4')
    expect(screen.queryByTestId('changes-more')).toBeNull()
  })

  it('a long text shows its first part, and all of it on request', async () => {
    const long = `${'word '.repeat(300)}end`
    const { user } = open('monitoring', alert({ changes: [change('content.description', 'Description', 'text', [long], ['Short'])] }))
    const text = await field('Description')
    expect(text.before.textContent!.length).toBeLessThan(610)
    const more = within(text.row).getByRole('button', { name: 'Show more: Description' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    await user.click(more)
    expect(within(text.row).getAllByRole('definition')[0]!.textContent).toBe(long)
    expect(within(text.row).getByRole('button', { name: 'Show less: Description' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('an image that is not at an https address, or does not load, shows its address in words', async () => {
    open('monitoring', alert({ changes: [change('images[0]', 'Main image', 'image', ['http://img.test/old.jpg'], ['https://img.test/new.jpg'])] }))
    const image = await field('Main image')
    expect(image.before.querySelector('img')).toBeNull()
    expect(image.before.textContent).toBe('This image cannot be shown here.http://img.test/old.jpg')
    fireEvent.error(within(image.after).getByAltText('Main image, now'))
    expect(image.after.textContent).toBe('This image did not load.https://img.test/new.jpg')
  })

  it('Mark as seen keeps the values on the screen', async () => {
    const changes = [change('content.title', 'Title', 'text', ['Old'], ['New'])]
    storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
    const { user, fetchMock } = open('monitoring', alert({ changes }))
    await field('Title')
    const real = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      return url.endsWith('/acknowledge') ? json(200, alert({ changes, lifecycle: 'acknowledged', acknowledged_at: T2 })) : real(input, init)
    })
    await user.click(screen.getByTestId('acknowledge'))
    await waitFor(() => expect(screen.getByTestId('alert-lifecycle-line').textContent).toContain('Someone marked it as seen'))
    expect((await field('Title')).after.textContent).toBe('New')
  })

  it('reads no alert for an issue that is no change', async () => {
    const { calls } = open('issue', alert(), { error_code: 'LISTING_SUPPRESSED' })
    await screen.findByTestId('issue-product-title')
    await waitFor(() => expect(calls.some((c) => c.path === '/products/p1')).toBe(true))
    expect(calls.some((c) => c.path.startsWith('/monitoring/alerts/'))).toBe(false)
  })
})

/** Label, value before, value now of every changed field on the screen. */
async function told() {
  await screen.findByText('What changed')
  return screen.getAllByTestId('alert-change').map((row) => [within(row).getByRole('heading').textContent, ...within(row).getAllByRole('definition').map((d) => d.querySelector('img')?.getAttribute('src') ?? d.textContent)])
}
/** The field is named by its change alone: no "Attributes" or path of the alert beside it. */
const noOtherName = async (place: Place) => {
  const text = (await card(place)).textContent ?? ''
  expect(text).not.toMatch(/Attributes|\b(?:content|attributes|facts|images)[.[]/)
  expect(within(await card(place)).queryByText('Field')).toBeNull()
}
const A = 'https://img.test/a.jpg'
const B = 'https://img.test/b.jpg'

describe.each(PLACES)('the client’s list of changes, on the %s page', (place) => {
  it('M9 title', async () => {
    open(place, alert({ field_path: 'content.title', changes: [change('content.title', 'Title', 'text', ['Cotton kurta'], ['Kurta'])] }), { field_path: 'content.title' })
    expect(await told()).toEqual([['Title', 'Cotton kurta', 'Kurta']])
    await noOtherName(place)
  })

  it('M10 description', async () => {
    open(place, alert({ changes: [change('content.description', 'Description', 'text', ['Soft cotton kurta.'], ['Kurta.'])] }))
    expect(await told()).toEqual([['Description', 'Soft cotton kurta.', 'Kurta.']])
    await noOtherName(place)
  })

  it('M11 attributes', async () => {
    open(place, alert({ changes: [change('attributes.fabric_type', 'Fabric', 'text', ['100% cotton'], ['Polyester']), change('attributes.color', 'Colour', 'text', ['Red'], ['Maroon'])] }))
    expect(await told()).toEqual([
      ['Fabric', '100% cotton', 'Polyester'],
      ['Colour', 'Red', 'Maroon'],
    ])
    await noOtherName(place)
  })

  it('M12 images', async () => {
    open(place, alert({ field_path: 'images[0]', changes: [change('images[0]', 'Main image', 'image', [A], []), change('images[1]', 'Image 2', 'image', [A], [B])] }), { field_path: 'images[0]' })
    expect(await told()).toEqual([
      ['Main image', A, 'No longer there'],
      ['Image 2', A, B],
    ])
    await noOtherName(place)
  })

  it('M13 category or product type', async () => {
    open(place, alert({ changes: [change('product_type', 'Product type', 'text', ['Kurta (KURTA)'], ['Dress (DRESS)'])] }))
    expect(await told()).toEqual([['Product type', 'Kurta (KURTA)', 'Dress (DRESS)']])
    await noOtherName(place)
  })

  it('M14 brand and identifiers', async () => {
    const changes = [
      change('facts.brand_name', 'Brand', 'text', ['Own brand'], ['Generic']),
      change('facts.identifier', 'Barcode', 'text', ['8901234567890'], []),
      change('asin', 'Product number (ASIN)', 'text', ['B0C9X12345'], ['B0D1Y67890']),
    ]
    open(place, alert({ changes }))
    expect(await told()).toEqual([
      ['Brand', 'Own brand', 'Generic'],
      ['Barcode', '8901234567890', 'No longer there'],
      ['Product number (ASIN)', 'B0C9X12345', 'B0D1Y67890'],
    ])
    await noOtherName(place)
  })
})

describe.each(PLACES)('an alert about what was sent, on the %s page', (place) => {
  const about = { field_path: 'sent_version', message: 'Amazon still shows this listing differently from what you sent. Open the listing to see both side by side.' }

  it('names the two sides as sent and on the marketplace, never as before and now', async () => {
    const changes = [change('content.title', 'Title', 'text', ['Cotton kurta'], ['Kurta']), change('attributes.fabric_type', 'Fabric', 'text', ['Cotton'], [])]
    open(place, alert({ ...about, changes }), about)
    expect(await screen.findByRole('heading', { name: 'What is different' })).toBeTruthy()
    expect(screen.queryByText('What changed')).toBeNull()
    const title = await field('Title')
    expect(title.names).toEqual([expect.stringMatching(/^You sent · Sent 21 Dec( 2026)?, 12:10$/), expect.stringMatching(/^On Amazon · Read 23 Dec( 2026)?, 12:12$/)])
    expect([title.before.textContent, title.after.textContent]).toEqual(['Cotton kurta', 'Kurta'])
    expect((await field('Fabric')).after.textContent).toBe('Not there')
  })

  it('a photo that is not there was still sent', async () => {
    const c = change('images[0]', 'Main image', 'image', [], [])
    open(place, alert({ ...about, changes: [{ ...c, before: { state: 'not_known', texts: [], cut: false, read_at: T1 } }] }), about)
    const image = await field('Main image')
    expect([image.before.textContent, image.after.textContent]).toEqual(['A photo', 'Not there'])
  })

  it('leads to both sides on the listing’s page', async () => {
    open(place, alert({ ...about, changes: null }), about)
    const link = await within(await card(place)).findByRole('link', { name: 'See both side by side' })
    expect(link.getAttribute('href')).toBe('/listings/$listingId/live#sent')
    expect(within(await card(place)).queryByRole('link', { name: 'Open listing health' })).toBeNull()
  })

  it('any other change does not', async () => {
    open(place, alert({ changes: null }))
    await within(await card(place)).findByRole('link', { name: place === 'monitoring' ? 'Open listing health' : 'Open product' })
    expect(screen.queryByRole('link', { name: 'See both side by side' })).toBeNull()
  })

  it('shows no made-up field name when the values are gone', async () => {
    open(place, alert({ ...about, changes: null }), about)
    expect((await card(place)).textContent).not.toMatch(/Sent version|sent_version/)
    expect(within(await card(place)).queryByText('Field')).toBeNull()
  })
})

describe('the name of the field when the values are gone', () => {
  it.each([
    ['asin', 'Product number (ASIN)'],
    ['amazon_title', 'Title on Amazon'],
    ['amazon_main_image', 'Main image on Amazon'],
  ])('%s', async (path, words) => {
    open('monitoring', alert({ field_path: path, changes: null }))
    expect(within(await card('monitoring')).getByText(words)).toBeTruthy()
  })
})
