import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ISSUE, L2, P1, summary, TASK } from '@/test/home-summary'
import { waitingDrafts, waitingDraftsLine, type HomeSummary } from './summary-model'

type LinkArgs = { to: string; params?: Record<string, string>; search?: Record<string, string>; children: ReactNode }
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, search, children, ...rest }: LinkArgs) => {
    let path = to
    for (const [k, v] of Object.entries(params ?? {})) path = path.replace(`$${k}`, v)
    const q = search ? new URLSearchParams(search).toString() : ''
    return (
      <a href={q ? `${path}?${q}` : path} {...rest}>
        {children}
      </a>
    )
  },
  useNavigate: () => vi.fn(),
}))
const can = vi.hoisted(() => ({ all: true }))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => can.all }))
const spend = vi.hoisted(() => ({ on: false }))
vi.mock('@/features/ai-spend/api', () => ({ useAiSpendEnabled: () => spend.on }))
// The Monitoring row has its own read and its own tests (features/monitoring/home-tile.test.tsx).
vi.mock('@/features/monitoring/home-tile', () => ({ MonitoringHomeTile: () => <div data-testid="home-monitoring-slot" /> }))

const { DashboardBody } = await import('./home-page')

afterEach(() => {
  cleanup()
  can.all = true
  spend.on = false
})

const view = (s: HomeSummary = summary()) =>
  render(
    <TooltipProvider>
      <DashboardBody brand="Loomline" name="Priya Shah" summary={s} updatedAt={Date.now()} />
    </TooltipProvider>,
  )

const href = (el: HTMLElement) => el.getAttribute('href')

describe('Home from the summary', () => {
  it('links to AI spend only while its switch is on and the role may read analytics (Q32)', () => {
    view()
    expect(screen.queryByTestId('home-ai-spend')).toBeNull()
    cleanup()
    spend.on = true
    view()
    expect(href(screen.getByTestId('home-ai-spend'))).toBe('/ai-spend')
    expect(screen.getByTestId('home-ai-spend').textContent).toBe('AI spend')
    cleanup()
    can.all = false
    view()
    expect(screen.queryByTestId('home-ai-spend')).toBeNull()
  })

  it('shows Needs you first, then what waits, with the feed beside it and last on a phone', () => {
    view()
    const tiles = screen.getByTestId('home-tiles')
    expect([...tiles.querySelectorAll('[data-testid$="-value"]')].map((e) => e.getAttribute('data-testid'))).toEqual(['tile-needs-value', 'tile-live-value', 'tile-working-value'])
    const blocks = screen.getByTestId('home-blocks')
    expect(blocks.previousElementSibling).toBe(tiles)
    const ids = ['waiting-card', 'agent-feed', 'home-monitoring-slot', 'home-marketplaces']
    const at = (id: string) => [...blocks.children].findIndex((c) => c.contains(screen.getByTestId(id)))
    expect(ids.map(at)).toEqual([0, 1, 2, 3])
    // jsdom has no layout: the class that puts the feed last below lg.
    expect(screen.getByTestId('agent-feed').classList).toContain('max-lg:order-last')
  })

  it('names the roadmap marketplaces in one line that opens Marketplaces', () => {
    view()
    const line = screen.getByTestId('home-mp-more')
    expect(line.textContent).toBe('On the roadmap: Myntra, AJIO, Meesho, Nykaa Fashion')
    expect(href(within(line).getByRole('link'))).toBe('/marketplaces')
  })

  it('offers the Inbox once: in the Waiting card only when the tile opens Products', () => {
    view()
    expect(href(screen.getByTestId('tile-needs-link'))).toBe('/inbox')
    expect(screen.queryByTestId('waiting-view-all')).toBeNull()
    cleanup()
    const s = summary()
    view({ ...s, needs_you: { ...s.needs_you, blocked: 1, blocked_without_issue: 1, questions: 0 } })
    expect(href(screen.getByTestId('tile-needs-link'))).toBe('/products?listing=problem')
    expect(href(screen.getByTestId('waiting-view-all'))).toBe('/inbox')
  })

  it('on half a phone a tile’s button wraps inside the card, and Connected wraps under the name', () => {
    // jsdom has no layout: the classes that let the label wrap. The real widths are in home-inbox.spec.ts.
    view()
    for (const id of ['tile-live-link', 'tile-working-link']) {
      const button = screen.getByTestId(id)
      expect(button.classList).toContain('whitespace-normal')
      expect(button.classList).not.toContain('whitespace-nowrap')
      expect(button.classList).toContain('max-w-full')
      expect(button.parentElement!.classList).toContain('max-w-full')
    }
    expect(screen.getAllByTestId('mp-connected')[0]!.parentElement!.classList).toContain('flex-wrap')
  })

  it('every tile shows its exact number, says what it counts and links to its filtered list', () => {
    view()
    expect(screen.getByTestId('tile-live-value').textContent).toBe('4')
    expect(screen.getByTestId('tile-working-value').textContent).toBe('1')
    expect(screen.getByTestId('tile-needs-value').textContent).toBe('4')
    expect(href(screen.getByTestId('tile-live-link'))).toBe('/products?listing=live')
    expect(href(screen.getByTestId('tile-working-link'))).toBe('/products?listing=in_progress')
    expect(href(screen.getByTestId('tile-needs-link'))).toBe('/inbox')
    expect(href(screen.getByTestId('tile-needs-listings'))).toBe('/products?listing=ready_to_approve')
    for (const id of ['tile-live', 'tile-working', 'tile-needs']) {
      expect(screen.getByTestId(`${id}-definition`).getAttribute('aria-label')).toMatch(/^What this counts: /)
    }
    expect(screen.getByTestId('tile-needs-caption').textContent).toBe('1 blocked listing, 1 blocking question, 1 to approve, 1 to send')
  })

  it('each waiting row names the product, the issue and the action, and opens the right place', () => {
    view()
    const card = screen.getByTestId('waiting-card')
    const titles = within(card).getAllByTestId('waiting-title').map((e) => e.textContent)
    expect(titles).toEqual(['Block Print Kurta', 'Block Print Kurta', 'Block Print Kurta'])
    const issues = within(card).getAllByTestId('waiting-issue').map((e) => e.textContent)
    expect(issues[0]).toBe('The title is longer than Amazon allows. · KURTA-001 · Amazon · 2 issues')
    const actions = within(card).getAllByTestId('waiting-action')
    expect(actions.map((a) => a.textContent)).toEqual(['Fix', 'Answer', 'Review'])
    expect(actions.map(href)).toEqual([`/inbox?item=issue%3A${ISSUE}`, `/inbox?item=task%3A${TASK}`, `/listings/${L2}/review`])
  })

  it('the agent feed lists completed, failed and pending work, and keeps Open Activity', () => {
    view()
    const feed = screen.getByTestId('agent-feed')
    const rows = within(feed).getAllByTestId('agent-feed-row')
    expect(rows.map((r) => r.getAttribute('data-state'))).toEqual(['pending', 'failed', 'completed'])
    expect(rows[1]!.textContent).toContain('Could not send Block Print Kurta to Flipkart')
    expect(rows[1]!.textContent).toContain('Failed')
    expect(href(within(rows[0]!).getAllByRole('link')[0]!)).toBe(`/products/${P1}`)
    expect(within(feed).getByTestId('agent-feed-sub').textContent).toBe('1 in progress · 1 failed')
    expect(href(within(feed).getByTestId('agent-feed-activity'))).toBe('/activity')
  })

  it('counts only the rows it shows: a failure further down the feed is not named above them', () => {
    const s = summary()
    const done = { ...s.activity[0]!, state: 'completed' as const, needs_fix: 0 }
    const failed = { ...s.activity[0]!, state: 'failed' as const }
    view({ ...s, activity: [...Array.from({ length: 6 }, () => done), failed, done] })
    expect(screen.getAllByTestId('agent-feed-row')).toHaveLength(6)
    expect(screen.queryByTestId('agent-feed-sub')).toBeNull()
    cleanup()
    view({ ...s, activity: [...Array.from({ length: 5 }, () => done), failed, failed] })
    expect(screen.getByTestId('agent-feed-sub').textContent).toBe('1 failed')
  })

  it('a marketplace card names its blocked product and a quiet card offers its next step', () => {
    const s = summary()
    view({
      ...s,
      by_marketplace: [s.by_marketplace[0]!, { ...s.by_marketplace[1]!, problem: 0, ready_to_publish: 0 }],
      marketplaces: [s.marketplaces[0]!, { ...s.marketplaces[1]!, next_step: 'none' }],
    })
    const amazon = screen.getByTestId('home-mp-amazon')
    expect(href(within(amazon).getByTestId('mp-problem'))).toBe(`/products/${P1}`)
    const flipkart = screen.getByTestId('home-mp-flipkart')
    expect(href(within(flipkart).getByTestId('mp-next'))).toBe('/products?marketplace=flipkart')
    // the "See N listings" number says what it counts, as every other card number does
    expect(within(flipkart).getByTestId('mp-next').textContent).toContain('Every listing on this marketplace, in any state.')
  })

  it('a connected marketplace with nothing listed offers to add a product', () => {
    const s = summary()
    view({
      ...s,
      by_marketplace: [
        s.by_marketplace[0]!,
        { marketplace: 'flipkart', listings: 0, live: 0, partly_live: 0, in_progress: 0, problem: 0, ready_to_approve: 0, ready_to_publish: 0 },
      ],
      marketplaces: [s.marketplaces[0]!, { ...s.marketplaces[1]!, next_step: 'add_listing' }],
    })
    const link = within(screen.getByTestId('home-mp-flipkart')).getByTestId('mp-next')
    expect(link.textContent).toBe('Add a product to list here')
    expect(href(link)).toBe('/add')
  })

  it('a missing account links to connect it, or says who can', () => {
    const s = summary()
    const missing = { ...s, marketplaces: [{ ...s.marketplaces[0]!, account: 'not_connected' as const, next_step: 'connect' as const }, s.marketplaces[1]!] }
    view(missing)
    expect(href(within(screen.getByTestId('home-mp-amazon')).getByTestId('mp-connect'))).toBe('/marketplaces?mp=amazon')
    cleanup()
    can.all = false
    view(missing)
    expect(within(screen.getByTestId('home-mp-amazon')).getByTestId('mp-connect-who').textContent).toMatch(/owner or admin/)
  })
})

describe('marketplace card numbers (client feedback item 6)', () => {
  it('each number opens its filtered list and carries its definition', () => {
    view()
    const amazon = screen.getByTestId('home-mp-amazon')
    expect(href(within(amazon).getByTestId('mp-chip-link'))).toBe('/products?listing=fully_live&marketplace=amazon')
    expect(href(within(amazon).getByTestId('mp-stat-partly'))).toBe('/products?listing=partly_live&marketplace=amazon')
    const working = within(amazon).getByTestId('mp-stat-working')
    expect(href(working)).toBe('/products?listing=in_progress&marketplace=amazon')
    expect(working.textContent).toMatch(/^1 in progress\. Being written or sent/)
    expect(href(within(amazon).getByTestId('mp-stat-approve'))).toBe('/products?listing=ready_to_approve&marketplace=amazon')
  })

  it('a connected marketplace says Connected and opens its account (Chrome pass 2)', () => {
    view()
    const link = within(screen.getByTestId('home-mp-amazon')).getByTestId('mp-connected')
    expect(link.textContent).toBe('Connected')
    expect(href(link)).toBe('/marketplaces?mp=amazon')
  })

  it('a paused marketplace says so, with its approved listings linked', () => {
    const s = summary()
    view({ ...s, by_marketplace: [{ ...s.by_marketplace[0]!, ready_to_publish: 2 }, s.by_marketplace[1]!] })
    const amazon = screen.getByTestId('home-mp-amazon')
    expect(within(amazon).getByTestId('mp-paused').textContent).toBe('Sending is paused by Kuinn for now; approved listings are ready.')
    expect(href(within(amazon).getByTestId('mp-stat-approved'))).toBe('/products?listing=approved&marketplace=amazon')
    expect(within(screen.getByTestId('home-mp-flipkart')).queryByTestId('mp-paused')).toBeNull()
  })

  it('several listings to fix link to the list of them', () => {
    const s = summary()
    view({ ...s, by_marketplace: [{ ...s.by_marketplace[0]!, problem: 3 }, s.by_marketplace[1]!] })
    const amazon = screen.getByTestId('home-mp-amazon')
    expect(within(amazon).queryByTestId('mp-problem')).toBeNull()
    const fix = within(amazon).getByTestId('mp-stat-fix')
    expect(fix.textContent).toMatch(/^3 listings to fix/)
    expect(href(fix)).toBe('/products?listing=problem&marketplace=amazon')
  })
})

describe('Home empty states explain how to start', () => {
  const quiet = (over: Partial<HomeSummary>) =>
    summary({
      needs_you_items: [],
      needs_you: { total: 0, blocked: 0, blocked_without_issue: 0, own_work: 0, waiting_on_account: 0, questions: 0, ready_to_approve: 0, ready_to_publish: 0, publishing_paused: 0, improve: 0 },
      activity: [],
      ...over,
    })

  it('no products: add the first one', () => {
    view(quiet({ products: 0 }))
    expect(screen.getByTestId('waiting-empty').textContent).toMatch(/Add your first product/)
    expect(href(screen.getByTestId('waiting-add'))).toBe('/add')
    expect(screen.getByTestId('agent-feed-empty').textContent).toMatch(/When you add a product/)
    expect(href(screen.getByTestId('agent-feed-activity'))).toBe('/activity')
  })

  it('no marketplace connected: connect one', () => {
    const s = summary()
    view(quiet({ marketplaces: s.marketplaces.map((m) => ({ ...m, account: 'not_connected' as const, next_step: 'connect' as const })) }))
    expect(href(screen.getByTestId('waiting-connect'))).toBe('/marketplaces')
  })

  it('all clear: nothing needs you', () => {
    view(quiet({}))
    expect(screen.getByTestId('waiting-empty').textContent).toMatch(/Nothing needs you right now/)
    expect(screen.queryByTestId('waiting-view-all')).toBeNull()
  })
})

describe('drafts that wait for the marketplace’s format', () => {
  const row = (marketplace: string, over = {}) => ({ marketplace, status: 'needs_review', display_state: 'draft', needs_you_count: 0, publish_state: 'waiting_for_format', ...over }) as never
  const show = (waiting: Parameters<typeof waitingDraftsLine>[1]) =>
    render(
      <TooltipProvider>
        <DashboardBody brand="Loomline" name="Priya Shah" summary={summary()} updatedAt={Date.now()} waiting={waiting} />
      </TooltipProvider>,
    )

  it('counts only them, per marketplace', () => {
    expect(waitingDrafts([row('amazon'), row('amazon', { publish_state: 'open' }), row('flipkart', { status: 'created', publish_state: null }), row('amazon', { publish_state: undefined })])).toEqual({ amazon: 1 })
    expect(waitingDraftsLine('amazon', { amazon: 2 })).toBe('Your drafts are ready. Sending to Amazon is not open for these types yet.')
  })

  it('says it on that marketplace’s card, and nothing otherwise', () => {
    show({ amazon: 1 })
    expect(within(screen.getByTestId('home-mp-amazon')).getByTestId('mp-waiting').textContent).toBe('Your draft is ready. Sending to Amazon is not open for this type yet.')
    expect(within(screen.getByTestId('home-mp-flipkart')).queryByTestId('mp-waiting')).toBeNull()
    for (const none of [null, undefined, {}]) {
      cleanup()
      show(none)
      expect(screen.queryByTestId('mp-waiting')).toBeNull()
    }
  })
})
