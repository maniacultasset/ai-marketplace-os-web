import { apiLogin, expect, loginAs, test, USERS } from './fixtures'
import { makeListing, watchApi } from './v2-support'

/**
 * Home (/home), Inbox (/inbox) and Issue detail (/issues/:id) against the live backend and demo
 * seed. Every number the UI shows is checked against the same API reads it is computed from. The
 * seed has no open questions or issues, so `beforeAll` drafts products with facts left out (stub AI,
 * needs the job worker); no test answers or dismisses anything.
 */

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })
const NIL = '00000000-0000-4000-8000-000000000000'

type PageBody<T> = { data: T[]; page: { has_more: boolean; next_cursor?: string | null } }

async function getAll<T>(request: import('@playwright/test').APIRequestContext, token: string, path: string, maxPages = 5) {
  const rows: T[] = []
  let cursor: string | null | undefined
  for (let i = 0; i < maxPages; i++) {
    const sep = path.includes('?') ? '&' : '?'
    const res = await request.get(`${path}${sep}limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { headers: auth(token) })
    expect(res.ok()).toBe(true)
    const body = (await res.json()) as PageBody<T>
    rows.push(...body.data)
    if (!body.page.has_more || !body.page.next_cursor) return { rows, complete: true }
    cursor = body.page.next_cursor
  }
  return { rows, complete: false }
}

interface OpenTask {
  id: string
  kind: string
  blocking: boolean
  question: string
  reason: string
  product_id?: string | null
  target_path?: string | null
  expected_answer?: { kind?: string } | null
}
interface OpenIssue { id: string; listing_id: string; severity: string; human_task_id?: string | null }
interface HomeSummary {
  needs_you: { total: number; blocked: number; questions: number }
  inbox: { open_items: number; questions: number; issues: number }
  needs_you_items: {
    kind: 'blocked' | 'question' | 'approve' | 'publish'
    task_id?: string | null
    issue_id?: string | null
    listing_id?: string | null
    product_id?: string | null
    product_sku?: string | null
    product_title?: string | null
  }[]
}
interface InboxGroups {
  enabled: boolean
  more: boolean
  total_items: number
  groups: { key: string; count: number; members_more: boolean; members: { task_id?: string | null; issue_id?: string | null; issue_ids?: string[] }[] }[]
}

/** Every open question and issue, and the Inbox's items: an issue linked to an open question shows once, as the question. */
async function openWork(request: import('@playwright/test').APIRequestContext, token: string) {
  const t = await getAll<OpenTask>(request, token, '/api/v1/tasks', 50)
  const i = await getAll<OpenIssue>(request, token, '/api/v1/issues', 50)
  expect(t.complete && i.complete).toBe(true)
  const ids = new Set(t.rows.map((x) => x.id))
  const alone = i.rows.filter((x) => !x.human_task_id || !ids.has(x.human_task_id))
  return { tasks: t.rows, issues: i.rows, keys: [...t.rows.map((x) => `task:${x.id}`), ...alone.map((x) => `issue:${x.id}`)] }
}

async function homeSummary(request: import('@playwright/test').APIRequestContext, token: string) {
  const res = await request.get('/api/v1/home/summary', { headers: auth(token) })
  expect(res.ok()).toBe(true)
  return (await res.json()) as HomeSummary
}

async function inboxGroups(request: import('@playwright/test').APIRequestContext, token: string) {
  const res = await request.get('/api/v1/inbox/groups?view=all', { headers: auth(token) })
  expect(res.ok()).toBe(true)
  return (await res.json()) as InboxGroups
}

/**
 * Open work for Acme: the same questions on two products (groups), and one question no other
 * product has (a single item). Only what is missing is made, so a retry or a used database keeps
 * its single item single.
 */
test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000)
  const { access_token } = await apiLogin(request, USERS.acme.owner)
  const draftWithout = (left: 'color' | 'fabric_type' | null) =>
    makeListing(request, access_token, 'INBOX', {
      gender: undefined,
      identifier_exemption: undefined,
      attributes: { color: 'blue', fabric_type: 'cotton', ...(left ? { [left]: undefined } : {}) },
    })

  const { tasks } = await openWork(request, access_token)
  const asked = (target: string) => tasks.filter((t) => t.target_path === target).length
  if (['facts.attributes.style', 'facts.identifier', 'facts.mrp'].some((t) => asked(t) < 2)) {
    await draftWithout(null)
    await draftWithout(null)
  }
  for (const fact of ['color', 'fabric_type'] as const) {
    const { enabled, groups } = await inboxGroups(request, access_token)
    if (!enabled || groups.some((g) => g.count === 1)) break
    await draftWithout(fact)
  }
})

test.describe('home', () => {
  test('first run or dashboard follows GET /listings, and Live counts only marketplace-confirmed listings', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const { rows, complete } = await getAll<{ status: string; marketplace_state: string }>(page.request, access_token, '/api/v1/listings')
    await loginAs(page, USERS.acme.owner, '/home')

    if (rows.length === 0) {
      await expect(page.getByRole('heading', { level: 1, name: /^Welcome/ })).toBeVisible()
      await expect(page.getByTestId('setup-card')).toBeVisible()
      // Every step comes from a real read; compliance defaults (no API) are gone.
      await expect(page.getByTestId('setup-compliance')).toHaveCount(0)
      await expect(page.getByTestId('setup-manufacturer')).toBeVisible()
      await expect(page.getByTestId('setup-approver')).toBeVisible()
      // A saved product with no draft is the next step itself; the ways to add stay below it.
      const p = await page.request.get('/api/v1/products?limit=1', { headers: auth(access_token) })
      const saved = ((await p.json()) as PageBody<unknown>).data.length > 0
      await expect(page.getByTestId('first-run-draft')).toHaveCount(saved ? 1 : 0)
      await expect(page.getByRole('heading', { name: saved ? 'Add another product' : 'Fastest ways to your first listing' })).toBeVisible()
      // The first-run buttons open the V1 add screens.
      await expect(page.getByTestId('route-photos')).toContainText('You add the price and what is on the label.')
      await page.getByTestId('route-photos').click()
      await page.getByTestId('first-run-add').click()
      await expect(page).toHaveURL(/\/add\/guided\?(.*&)?start=photos/)
      return
    }
    const live = rows.filter((l) => l.marketplace_state === 'live').length
    await expect(page.getByRole('heading', { level: 1, name: /^(Good (morning|afternoon|evening), |Home$)/ })).toBeVisible()
    await expect(page.getByTestId('tile-live-value')).toHaveText(complete ? String(live) : new RegExp(`^${live}\\+$`))
  })

  test('on a small phone every tile keeps its button inside the card, and nothing scrolls sideways', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(access_token) })
    test.skip(((await l.json()) as PageBody<unknown>).data.length === 0, 'first run: no dashboard tiles')
    await page.setViewportSize({ width: 390, height: 900 })
    await loginAs(page, USERS.acme.owner, '/home')
    await expect(page.getByTestId('home-tiles')).toBeVisible()
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 900 })
      for (const id of ['tile-live-link', 'tile-working-link', 'tile-needs-link']) {
        // The space from the button to its card's right edge: the card's own 16 px padding.
        const space = () =>
          page.getByTestId(id).evaluate((el) => el.closest('[data-emphasis]')!.getBoundingClientRect().right - el.getBoundingClientRect().right)
        await expect.poll(space, { message: `${id} at ${width} px` }).toBeGreaterThanOrEqual(16)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
  })

  test('on a touch phone a tap on the info mark of a tile says what it counts, with a 44px target', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      const page = await context.newPage()
      const { access_token } = await apiLogin(page.request, USERS.acme.owner)
      const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(access_token) })
      test.skip(((await l.json()) as PageBody<unknown>).data.length === 0, 'first run: no dashboard tiles')
      await loginAs(page, USERS.acme.owner, '/home')
      const info = page.getByTestId('tile-live-definition')
      await expect(info).toBeVisible()
      const reach = await info.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
        const hit = (dx: number, dy: number) => document.elementFromPoint(x + dx, y + dy)?.closest('button') === el
        return [hit(-21, 0), hit(21, 0), hit(0, -21), hit(0, 21)]
      })
      expect(reach).toEqual([true, true, true, true])
      await info.tap()
      await expect(page.getByRole('tooltip')).toBeVisible()
    } finally {
      await context.close()
    }
  })

  test('Needs you and "Waiting for you" match open tasks and issues', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(access_token) })
    test.skip(((await l.json()) as PageBody<unknown>).data.length === 0, 'first run: no dashboard tiles')
    const open = await openWork(page.request, access_token)
    const s = await homeSummary(page.request, access_token)
    const items = s.needs_you_items
    expect(items.length).toBeGreaterThan(0)

    // The summary Home reads is the open work itself: its counts, and the rows it picks (five at most).
    expect(s.inbox.open_items).toBe(open.keys.length)
    expect(s.needs_you.questions).toBe(open.tasks.filter((t) => t.blocking).length)
    expect(items).toHaveLength(Math.min(5, s.needs_you.total))
    for (const i of items) {
      if (i.kind === 'question') expect(open.tasks.find((t) => t.id === i.task_id)?.blocking).toBe(true)
      if (i.issue_id) expect(open.issues.find((x) => x.id === i.issue_id)).toMatchObject({ listing_id: i.listing_id, severity: 'error' })
    }

    await loginAs(page, USERS.acme.owner, '/home')
    await expect(page.getByTestId('tile-needs-value')).toHaveText(s.needs_you.total.toLocaleString('en-IN'))
    // The Inbox's own number, so the two screens reconcile.
    const n = open.keys.length
    await expect(page.getByTestId('tile-needs-aside')).toContainText(`The Inbox has ${n.toLocaleString('en-IN')} open ${n === 1 ? 'item' : 'items'}.`)
    const card = page.getByTestId('waiting-card')
    await expect(card.getByTestId('waiting-title')).toHaveCount(items.length)
    // Each row names its product and opens its own question, issue, listing or product.
    for (const [k, i] of items.entries()) {
      const name = i.product_title?.trim() || i.product_sku
      if (name) await expect(card.getByTestId('waiting-title').nth(k)).toHaveText(name)
      const id = i.task_id ?? i.issue_id ?? (i.kind === 'blocked' ? i.product_id : i.listing_id)
      await expect(card.getByTestId('waiting-action').nth(k)).toHaveAttribute('href', new RegExp(id!))
    }
    // The Inbox is offered once: on the tile, or on the card when the tile opens Products instead.
    const tileOpensInbox = (await page.getByTestId('tile-needs-link').getAttribute('href')) === '/inbox'
    const all = card.getByTestId('waiting-view-all')
    if (s.needs_you.blocked + s.needs_you.questions > 0 && !tileOpensInbox) await expect(all).toHaveAttribute('href', '/inbox')
    else await expect(all).toHaveCount(0)
  })

  test('unsupported marketplaces are honest: On the roadmap, waitlist disabled', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(access_token) })
    test.skip(((await l.json()) as PageBody<unknown>).data.length === 0, 'first run: no marketplace row')
    await loginAs(page, USERS.acme.owner, '/home')
    // One line on Home; the rows and their waitlist buttons are one click away.
    const more = page.getByTestId('home-mp-more')
    await expect(more).toHaveText(/^On the roadmap: .*Myntra.*AJIO/)
    await more.getByRole('link').click()
    await expect(page).toHaveURL(/\/marketplaces$/)
    await page.getByTestId('roadmap-fold').click()
    const join = page.getByRole('button', { name: /Join waitlist/ })
    await expect(join).toHaveCount(4)
    for (const b of await join.all()) await expect(b).toHaveAttribute('aria-disabled', 'true')
  })

  test('Add products is hidden for a reviewer', async ({ page }) => {
    await loginAs(page, USERS.acme.reviewer, '/home')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('home-add-products')).toHaveCount(0)
    await expect(page.getByTestId('first-run-add')).toHaveCount(0)
  })

  test('no horizontal scroll at 390px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await loginAs(page, USERS.acme.owner, '/home')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  })
})

test.describe('inbox', () => {
  test('counts match GET /home/summary inbox and the list matches GET /tasks and GET /issues', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const open = await openWork(page.request, access_token)
    const { inbox } = await homeSummary(page.request, access_token)
    expect(inbox).toMatchObject({ open_items: open.keys.length, questions: open.tasks.length, issues: open.issues.length })
    expect(inbox.open_items).toBeGreaterThan(0)
    const grouped = await inboxGroups(page.request, access_token)

    await loginAs(page, USERS.acme.owner, '/inbox')
    await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible()
    // B28: the exact count at any volume, the same number the sidebar badge reads.
    await expect(page.getByTestId('inbox-open-count')).toHaveText(`${inbox.open_items.toLocaleString('en-IN')} open`)
    const cards = page.getByTestId('inbox-list').locator('[data-item]')
    const shown = () => cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-item')!))

    if (!grouped.enabled) {
      // One row per open item, a page at a time.
      const more = page.getByTestId('inbox-list').getByRole('button', { name: 'Load more' })
      await expect(cards.first()).toBeVisible()
      while (await more.isVisible()) {
        const before = await cards.count()
        await more.click()
        await expect.poll(() => cards.count()).toBeGreaterThan(before)
      }
      await expect.poll(async () => (await shown()).sort()).toEqual([...open.keys].sort())
      return
    }

    // G1: identical items are one card with their count; a group of one is its item. The groups hold
    // every open item exactly once (the read lists 300 groups, 1,000 rows of each, and says `more`).
    const memberKeys = grouped.groups.flatMap((g) =>
      g.members.flatMap((m) => (m.task_id ? [`task:${m.task_id}`] : (m.issue_ids?.length ? m.issue_ids : [m.issue_id]).map((id) => `issue:${id}`))),
    )
    expect(grouped.total_items).toBe(open.keys.length)
    // beforeAll made both, so neither kind of card goes unchecked.
    expect(grouped.groups.some((g) => g.count > 1)).toBe(true)
    expect(grouped.groups.some((g) => g.count === 1), 'no item stands alone: seed the backend again').toBe(true)
    if (grouped.more || grouped.groups.some((g) => g.members_more)) expect(open.keys).toEqual(expect.arrayContaining(memberKeys))
    else expect([...memberKeys].sort()).toEqual([...open.keys].sort())
    const expected = grouped.groups.map((g) => {
      const [m] = g.members
      return g.count > 1 ? `group:${g.key}` : m!.task_id ? `task:${m!.task_id}` : `issue:${m!.issue_id}`
    })
    await expect(cards).toHaveCount(expected.length)
    // The server puts only blocking first; the page also keeps Kuinn's own and the serious ones together.
    expect((await shown()).sort()).toEqual([...expected].sort())
    const headings = await page.getByTestId('inbox-heading').allTextContents()
    expect(headings.length).toBeGreaterThan(0)
    expect(new Set(headings).size).toBe(headings.length)
    const many = grouped.groups.filter((g) => g.count > 1)
    await expect(page.getByTestId('inbox-item')).toHaveCount(grouped.groups.length - many.length)
    const countOf = await page.getByTestId('inbox-group').evaluateAll((els) => els.map((e) => [e.getAttribute('data-item')!, Number(e.getAttribute('data-count'))] as const))
    expect(Object.fromEntries(countOf)).toEqual(Object.fromEntries(many.map((g) => [`group:${g.key}`, g.count])))
    const counts = countOf.map(([, c]) => c)
    if (grouped.more) await expect(page.getByTestId('inbox-groups-more')).toBeVisible()
    else expect(counts.reduce((x, c) => x + c, grouped.groups.length - many.length)).toBe(inbox.open_items)
  })

  test('a brand with nothing open sees the empty Inbox', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.bharat.owner)
    const { inbox } = await homeSummary(page.request, access_token)
    test.skip(inbox.open_items > 0, 'Bharat Home has open work on this database')
    await loginAs(page, USERS.bharat.owner, '/inbox')
    await expect(page.getByTestId('inbox-open-count')).toHaveText('0 open')
    await expect(page.getByTestId('inbox-empty')).toBeVisible()
  })

  test('views and statuses live in the URL and query the API', async ({ page }) => {
    await loginAs(page, USERS.acme.owner, '/inbox')
    const list = page.getByTestId('inbox-list')
    await list.getByRole('radio', { name: /All issues/ }).click()
    await expect(page).toHaveURL(/view=issues/)
    const req = page.waitForRequest((r) => r.url().includes('/api/v1/issues') && r.url().includes('status=dismissed'))
    await page.getByTestId('inbox-issue-status').click()
    await page.getByRole('option', { name: 'Dismissed' }).click()
    await req
    await expect(page).toHaveURL(/status=dismissed/)

    await list.getByRole('radio', { name: /Questions/ }).click()
    const tReq = page.waitForRequest((r) => r.url().includes('/api/v1/tasks') && r.url().includes('status=answered'))
    await page.getByTestId('inbox-task-status').click()
    await page.getByRole('option', { name: 'Answered' }).click()
    await tReq
    await expect(page).toHaveURL(/tasks=answered/)
  })

  test('junk deep-link params fall back to defaults', async ({ page }) => {
    await loginAs(page, USERS.acme.owner, '/inbox?view=bogus&item=task:12&status=nope')
    await expect(page.getByTestId('inbox-list').getByRole('radio', { name: /^All[\s\d,]*$/, checked: true })).toBeVisible()
  })

  test('a question shows its reason and only the actions its kind takes; opening one answers nothing', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const { tasks } = await openWork(page.request, access_token)
    // The same kind can open different cards, by what it asks for: one task of each is opened.
    const cardOf = (t: OpenTask) => {
      const fact = t.kind === 'missing_fact' || t.kind === 'conflicting_facts'
      if (fact && t.product_id && /^facts\.(attributes\.[a-z0-9_]{1,64}|gender|hsn_code|country_of_origin)$/.test(t.target_path ?? ''))
        return `answer:${t.expected_answer?.kind}`
      if (t.kind === 'reconnect_account' || t.kind === 'category_review') return t.kind
      if (t.kind === 'marketplace_error_review' || t.kind === 'permission_decision') return 'account'
      if (t.product_id && /^(variants\[[^\]]+\]\.)?facts\.identifier$/.test(t.target_path ?? '')) return 'identifier'
      if (t.product_id && t.kind === 'image_replacement') return t.kind
      if (t.product_id && (t.target_path === 'facts.mrp' || t.target_path === 'facts.selling_price')) return 'price'
      return 'soon'
    }
    const byCard = new Map(tasks.map((t) => [cardOf(t), t]))
    // The three cards beforeAll's products open; the others are checked when the brand has one.
    expect([...byCard.keys()]).toEqual(expect.arrayContaining(['answer:text', 'identifier', 'price']))

    await loginAs(page, USERS.acme.owner, '/inbox')
    const sent = watchApi(page, /^\/tasks\/[^/]+\/(answer|close)$/)
    for (const [card, task] of byCard) {
      await test.step(card, async () => {
        await page.goto(`/inbox?item=task:${task.id}`)
        const detail = page.getByTestId('task-detail')
        await expect(detail).toHaveAttribute('data-task-id', task.id)
        // The API writes a fact's key ("the mrp"); the screen puts MRP, SKU, HSN and GST in capitals.
        await expect(detail.getByTestId('task-question')).toHaveText(task.question, { ignoreCase: true })
        // A photo task's codes are put into words, so its text is not the API's.
        if (card === 'image_replacement') await expect(detail.getByTestId('task-reason')).not.toBeEmpty()
        else await expect(detail.getByTestId('task-reason')).toHaveText(task.reason, { ignoreCase: true })

        const answer = detail.getByRole('region', { name: 'Your answer' })
        if (card.startsWith('answer:')) {
          await expect(answer).toHaveAttribute('data-answer-kind', task.expected_answer!.kind!)
          const save = answer.getByRole('button', { name: 'Save answer' })
          if (card === 'answer:acknowledge') {
            await expect(answer.getByRole('button', { name: 'Got it' })).toBeEnabled()
          } else {
            await expect(answer.getByRole('button', { name: 'Skip this question' })).toBeEnabled()
            if (card === 'answer:multi_enum') {
              // More than one value cannot be sent from here yet, and the card says so.
              await expect(answer.getByTestId('answer-read-only')).toBeVisible()
              await expect(save).toHaveCount(0)
            } else {
              const choice = card === 'answer:enum' || card === 'answer:boolean'
              await expect(answer.getByRole(choice ? 'radio' : 'textbox').first()).toBeEnabled()
              // Save with no answer is refused on the screen, not sent.
              await save.click()
              await expect(answer.getByRole('alert')).toBeVisible()
            }
          }
        } else {
          await expect(answer).toHaveCount(0)
        }

        // "Coming soon" is only for a question no screen here can answer, and its button stays off.
        if (card === 'soon') {
          await expect(detail.getByTestId('answer-soon')).toContainText('Answering from here is coming soon.')
          await expect(detail.getByTestId('task-confirm')).toHaveAttribute('aria-disabled', 'true')
          return
        }
        await expect(detail.getByTestId('answer-soon')).toHaveCount(0)
        await expect(detail.getByTestId('task-confirm')).toHaveCount(0)
        if (card === 'identifier') {
          await expect(detail.getByTestId('identifier-how')).toBeVisible()
          await expect(detail.getByTestId('task-add-barcode')).toHaveAttribute('href', new RegExp(`/products/${task.product_id}`))
        } else if (card === 'price') {
          // The price is typed on the product, so the one button goes there.
          await expect(detail.getByTestId('price-how')).toBeVisible()
          await expect(detail.getByTestId('task-add-price')).toHaveAttribute('href', new RegExp(`/products/${task.product_id}`))
        } else if (card === 'image_replacement') {
          await expect(detail.getByTestId('image-task-how')).toBeVisible()
          await expect(detail.getByTestId('task-open-photos')).toHaveAttribute('href', new RegExp(`/products/${task.product_id}\\?tab=media`))
        } else if (card === 'category_review') {
          await expect(detail.getByTestId('task-open-product')).toHaveAttribute('href', new RegExp(`/products/${task.product_id}`))
        } else if (card === 'reconnect_account') {
          // It closes on reconnect, so no answer controls.
          await expect(detail.getByTestId('reconnect-how')).toBeVisible()
          await expect(detail.getByTestId('task-reconnect')).toBeVisible()
        } else if (card === 'account') {
          // A refused publish's account task takes no answer: the marketplace's words and real links.
          await expect(detail.getByTestId('account-task')).toBeVisible()
          await expect(detail.getByTestId('account-task-help')).toBeVisible()
          await expect(detail.getByRole('radio')).toHaveCount(0)
        }
      })
    }
    // beforeAll's products have no MRP, and the question and its reason say it in capitals.
    const mrp = tasks.find((t) => t.target_path === 'facts.mrp')
    expect(mrp).toBeTruthy()
    await page.goto(`/inbox?item=task:${mrp!.id}`)
    const detail = page.getByTestId('task-detail')
    await expect(detail).toHaveAttribute('data-task-id', mrp!.id)
    await expect(detail.getByTestId('task-question')).toContainText('MRP')
    await expect(detail.getByTestId('task-question')).not.toContainText(/\bmrp\b/)
    await expect(detail.getByTestId('task-reason')).not.toContainText(/\bmrp\b/)
    expect(sent).toEqual([])
  })

  test('mobile: list first, item with a back link (15b)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await loginAs(page, USERS.acme.owner, '/inbox')
    await expect(page.getByTestId('inbox-list')).toBeVisible()
    await expect(page.getByTestId('inbox-detail')).toBeHidden()
    // The first card, a single item or a group of identical ones.
    const first = page.getByTestId('inbox-list').locator('[data-item]').first()
    await first.click()
    await expect(page.getByTestId('inbox-list')).toBeHidden()
    await expect(page.getByTestId('inbox-detail')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  })

  test('dismiss: Idempotency-Key is required, unknown id is 404, operator is 403', async ({ page }) => {
    const owner = await apiLogin(page.request, USERS.acme.owner)
    const noKey = await page.request.post(`/api/v1/issues/${NIL}/dismiss`, { headers: auth(owner.access_token) })
    expect(noKey.status()).toBe(422)
    const unknown = await page.request.post(`/api/v1/issues/${NIL}/dismiss`, {
      headers: { ...auth(owner.access_token), 'Idempotency-Key': `pw-${Date.now()}` },
    })
    expect(unknown.status()).toBe(404)
    const operator = await apiLogin(page.request, USERS.acme.operator)
    const denied = await page.request.post(`/api/v1/issues/${NIL}/dismiss`, {
      headers: { ...auth(operator.access_token), 'Idempotency-Key': `pw-op-${Date.now()}` },
    })
    expect(denied.status()).toBe(403)
    expect((await denied.json()).error.type).toBe('PERMISSION_DENIED')
  })

  test('dismiss is offered to a reviewer on open warnings only, never to an operator', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.reviewer)
    // An issue behind an open question opens as that question, never as its own item.
    const { issues, keys } = await openWork(page.request, access_token)
    const own = issues.filter((i) => keys.includes(`issue:${i.id}`))
    const warning = own.find((i) => i.severity === 'warning')
    const error = own.find((i) => i.severity === 'error')
    expect(warning && error).toBeTruthy()

    await loginAs(page, USERS.acme.reviewer, `/inbox?item=issue:${warning!.id}`)
    await expect(page.getByTestId('issue-pane').getByTestId('issue-dismiss')).toBeVisible()
    await loginAs(page, USERS.acme.operator, `/inbox?item=issue:${warning!.id}`)
    await expect(page.getByTestId('issue-pane')).toBeVisible()
    await expect(page.getByTestId('issue-dismiss')).toHaveCount(0)
    await loginAs(page, USERS.acme.reviewer, `/inbox?item=issue:${error!.id}`)
    await expect(page.getByTestId('issue-pane')).toBeVisible()
    await expect(page.getByTestId('issue-dismiss')).toHaveCount(0)
  })

  test('sidebar badge matches the Inbox count from GET /home/summary on any page', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const res = await page.request.get('/api/v1/home/summary', { headers: auth(access_token) })
    const n = ((await res.json()) as { inbox: { open_items: number } }).inbox.open_items
    await loginAs(page, USERS.acme.owner, '/products')
    const badge = page.getByTestId('inbox-nav-badge')
    // B28: one count, one cap ("99+"), never a first-page "50+".
    if (n === 0) await expect(badge).toHaveCount(0)
    else await expect(badge).toHaveText(n > 99 ? '99+' : String(n))
  })
})

test.describe('issue detail', () => {
  test('shows the raw marketplace text unchanged and the listing’s submissions', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const res = await page.request.get('/api/v1/issues?limit=50', { headers: auth(access_token) })
    // Only a marketplace's own words are shown raw; Kuinn's checks speak in plain language.
    const issue = ((await res.json()) as PageBody<{ id: string; listing_id: string; source: string; raw_message?: string | null; message: string }>).data.find(
      (x) => x.source.endsWith('_adapter'),
    )
    test.skip(!issue, 'the demo seed has no open marketplace issues')

    await loginAs(page, USERS.acme.owner, `/issues/${issue!.id}?listing=${issue!.listing_id}`)
    const card = page.getByTestId('issue-card')
    await expect(card).toHaveAttribute('data-issue-id', issue!.id)
    await expect(card.getByTestId('issue-raw')).toContainText(issue!.raw_message ?? issue!.message)
    await expect(page.getByTestId('attempts-card')).toBeVisible()
  })

  test('a deep link without ?listing= still finds the issue; an unknown id is not found', async ({ page }) => {
    const { access_token } = await apiLogin(page.request, USERS.acme.owner)
    const res = await page.request.get('/api/v1/issues?limit=1', { headers: auth(access_token) })
    const issue = ((await res.json()) as PageBody<{ id: string }>).data[0]
    if (issue) {
      await loginAs(page, USERS.acme.owner, `/issues/${issue.id}`)
      await expect(page.getByTestId('issue-card')).toHaveAttribute('data-issue-id', issue.id)
    }
    await loginAs(page, USERS.acme.owner, `/issues/${NIL}`)
    await expect(page.getByText('Issue not found')).toBeVisible()
  })
})
