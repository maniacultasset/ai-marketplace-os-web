import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Issue } from '@/features/inbox/model'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, params: _params, children, ...rest }: { to: string; search?: unknown; params?: unknown; children: ReactNode }) => (
    <a href={to} data-search={JSON.stringify(search)} {...rest}>
      {children}
    </a>
  ),
}))
// Every right, so a hidden control is hidden by the issue's state, not by the role.
const role = vi.hoisted(() => ({ can: (_action: string): boolean => true }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => role.can }))
vi.mock('@/features/inbox/dismiss-issue', () => ({ DismissIssueButton: () => <button type="button">Dismiss</button> }))
// SI11: a closed fix reads its listing and the resolution read; these tests run with neither.
vi.mock('@/features/listings/api', async (orig) => ({ ...(await orig<object>()), useListing: () => ({ data: undefined }) }))
vi.mock('@/features/listing-flow/api', async (orig) => ({ ...(await orig<object>()), useListingResolution: () => ({ data: undefined }) }))
// Item 17: owner approval off (the brand read needs a QueryClient these tests do not mount).
vi.mock('@/features/team-account/approver', async (orig) => ({ ...(await orig<object>()), useOwnerMayApproveOwn: () => false }))

// A price question reads the product: is the price there by now?
const productRead = vi.hoisted(() => ({ value: { isPending: false } as { isPending: boolean; data?: unknown } }))
vi.mock('@/features/products/api', async (orig) => ({ ...(await orig<object>()), useProduct: () => productRead.value }))
vi.mock('@/features/listings/regenerate-action', () => ({
  RegenerateListings: ({ variant = 'primary' }: { variant?: string }) => (
    <button type="button" data-testid="answer-regenerate" data-variant={variant}>
      Regenerate listing
    </button>
  ),
}))

// The health link reads the brand's switch.
const health = vi.hoisted(() => ({ on: true }))
vi.mock('@/features/listing-health/api', () => ({ useListingHealthEnabled: () => health.on }))

const monitoring = vi.hoisted(() => ({ on: true }))
vi.mock('@/features/monitoring/api', async (orig) => ({ ...(await orig<object>()), useMonitoringEnabled: () => monitoring.on }))

const { InboxDetail } = await import('./inbox-detail')

afterEach(() => {
  cleanup()
  role.can = () => true
  productRead.value = { isPending: false }
})

const ID = '0b1c2d3e-0000-4000-8000-000000001001'
const base: Issue = {
  id: ID,
  listing_id: '0b1c2d3e-0000-4000-8000-000000000201',
  listing_version_id: '0b1c2d3e-0000-4000-8000-000000000202',
  marketplace: 'amazon',
  status: 'open',
  severity: 'warning',
  error_code: 'FIELD_TOO_LONG',
  error_class: 'content_error',
  field_path: 'content.title',
  message: 'Title is 212 characters; the limit is 200.',
  suggestion: 'Shorten the title.',
  source: 'rules_engine',
  retry_class: 'user_action',
  auto_fixable: true,
  occurrences: 1,
  first_seen_at: '2026-11-07T09:00:00Z',
  last_seen_at: '2026-11-07T09:00:00Z',
  created_at: '2026-11-07T09:00:00Z',
  updated_at: '2026-11-07T09:00:01Z',
}

function show(issue: Issue) {
  const item = { kind: 'issue' as const, id: issue.id, at: issue.last_seen_at, issue }
  return render(
    <TooltipProvider>
      <InboxDetail selectedKey={`issue:${ID}`} items={[item]} pending={false} search={{}} products={{ map: new Map(), pending: false }} />
    </TooltipProvider>,
  )
}

/** The badge comes from listing-flow/auto-fix.tsx, which takes the word "Kuinn" in its own change. */
const REWRITTEN = /Rewritten by Kuinn/

describe('Inbox issue pane', () => {
  it('a health issue reads "Listing health" and opens the health page, never its code', () => {
    show({ ...base, source: 'health', error_code: 'HEALTH_CONTENT_WEAK', message: 'Fix the open errors on Amazon.' })
    const pane = screen.getByTestId('issue-pane')
    expect(screen.getByRole('heading', { name: 'Listing health' })).toBeTruthy()
    expect(pane.textContent).not.toContain('Health content weak')
    const link = screen.getByTestId('open-health')
    expect(link.textContent).toBe('Open health')
    expect(link.getAttribute('href')).toBe('/listings/$listingId/health')
  })

  it('an issue the monitor raised links to this listing’s alerts, only while Monitoring is on', () => {
    const raised: Issue = { ...base, source: 'monitor', error_code: 'LISTING_SUPPRESSED' }
    const { unmount } = show(raised)
    const link = screen.getByTestId('open-monitoring')
    expect(link.textContent).toBe('See what changed')
    expect(link.getAttribute('href')).toBe('/monitoring')
    expect(JSON.parse(link.getAttribute('data-search')!)).toEqual({ listing: raised.listing_id })
    unmount()
    monitoring.on = false
    const off = show(raised)
    monitoring.on = true
    expect(screen.queryByTestId('open-monitoring')).toBeNull()
    off.unmount()
    show(base)
    expect(screen.queryByTestId('open-monitoring')).toBeNull()
  })

  it('a listing that is not as it was sent leads to both sides on its own page', () => {
    show({ ...base, source: 'monitor', error_code: 'CONTENT_DRIFT', field_path: 'sent_version' })
    const link = screen.getByTestId('open-sent')
    expect(link.textContent).toBe('See both side by side')
    expect(link.getAttribute('href')).toBe('/listings/$listingId/live')
    expect(screen.queryByTestId('open-monitoring')).toBeNull()
    expect(screen.getByTestId('issue-pane').textContent).not.toMatch(/sent.version/i)
  })

  it('shows no health link for another issue, or while Listing Health is off', () => {
    const { unmount } = show(base)
    expect(screen.queryByTestId('open-health')).toBeNull()
    unmount()
    health.on = false
    show({ ...base, source: 'health', error_code: 'UNSUPPORTED_CLAIM' })
    health.on = true
    expect(screen.getByRole('heading', { name: 'Listing health' })).toBeTruthy()
    expect(screen.queryByTestId('open-health')).toBeNull()
  })

  it('shows an auto-fixed issue as resolved, with what Kuinn changed', () => {
    show({
      ...base,
      status: 'auto_fixed',
      resolution: 'deterministic_fix',
      resolved_at: '2026-11-07T09:00:01Z',
      action_taken: 'Shortened the title at a word boundary from 212 to 198 characters to fit the 200-character limit.',
    })
    const pane = screen.getByTestId('issue-pane')
    expect(pane.textContent).toContain('Auto-fixed')
    expect(pane.textContent).not.toContain('Needs you')
    expect(screen.getByTestId('issue-fix-change').textContent).toContain('Shortened the title at a word boundary')
    expect(pane.textContent).toContain('Nothing is needed from you.')
    expect(pane.textContent).toContain('Nothing. Kuinn fixed this on its own.')
    // No work is offered for a fixed issue.
    expect(pane.textContent).not.toContain('Suggested fix')
    expect(pane.textContent).not.toContain('Needs a person')
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    expect(pane.textContent).not.toMatch(REWRITTEN)
  })

  it('labels an AI rewrite of the field', () => {
    // An AI rewrite closes as resolved (the database allows auto_fixed only for code fixes).
    show({ ...base, status: 'resolved', resolution: 'ai_correction', resolved_at: '2026-11-07T09:00:01Z', action_taken: 'Rewrote the title to fit.' })
    const pane = screen.getByTestId('issue-pane')
    expect(screen.getByTestId('issue-fix-trail').textContent).toMatch(REWRITTEN)
    expect(pane.textContent).toContain('Auto-fixed')
    expect(pane.textContent).toContain('Nothing. Kuinn fixed this on its own.')
  })

  it('keeps "In plain language" for a dismissed warning', () => {
    show({ ...base, status: 'dismissed', resolution: 'accepted_warning', plain_message: 'The title is a little long.' })
    const pane = screen.getByTestId('issue-pane')
    expect(pane.textContent).toContain('In plain language')
    expect(pane.textContent).not.toContain('What was wrong')
    expect(screen.queryByTestId('issue-fix-trail')).toBeNull()
  })

  it('keeps an open warning as work for a person', () => {
    show(base)
    const pane = screen.getByTestId('issue-pane')
    expect(screen.queryByTestId('issue-fix-trail')).toBeNull()
    expect(pane.textContent).toContain('Suggested fix')
    expect(pane.textContent).toContain('Needs a person')
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })
})

describe('Inbox image replacement task', () => {
  const PRODUCT = '0b1c2d3e-0000-4000-8000-000000000301'
  const task = {
    id: ID,
    kind: 'image_replacement' as const,
    question: 'Replace the main image',
    reason: 'The background is not white.',
    expected_answer: 'none',
    suggestions: [],
    status: 'open',
    resume_from: null,
    product_id: PRODUCT,
    created_at: '2026-11-07T09:00:00Z',
    updated_at: '2026-11-07T09:00:00Z',
  } as never
  const item = { kind: 'task' as const, id: ID, at: '2026-11-07T09:00:00Z', task }
  const showTask = (photoFixes: boolean | undefined, over: Record<string, unknown> = {}) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <InboxDetail
            selectedKey={`task:${ID}`}
            items={[{ ...item, task: { ...(task as object), ...over } as never }]}
            pending={false}
            search={{}}
            products={{ map: photoFixes === undefined ? new Map() : new Map([[PRODUCT, { sku: 'S1', title: 'Tee', photoFixes }]]), pending: false }}
          />
        </TooltipProvider>
      </QueryClientProvider>,
    )

  it.each([true, false, undefined])('offers Fix the photo and no dead answer controls (photo fixes: %s)', (photoFixes) => {
    showTask(photoFixes)
    expect(screen.getByTestId('task-open-photos').textContent).toContain('Fix the photo')
    expect(screen.queryByTestId('answer-soon')).toBeNull()
    expect(screen.queryByTestId('task-confirm')).toBeNull()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getByTestId('task-detail').textContent).not.toContain('coming soon')
    const how = screen.getByTestId('image-task-how').textContent ?? ''
    expect(how.includes('Make white background')).toBe(photoFixes === true)
    expect(how).toContain('write the listing again')
  })

  it('words a stored reason with raw check codes for the seller (prod demo 9 Nov)', () => {
    showTask(true, { reason: 'The current image failed these checks: BACKGROUND OFF, RESOLUTION LOW, WRONG ASPECT.' })
    const reason = screen.getByTestId('task-reason').textContent ?? ''
    expect(reason).toBe(
      'The current photo can’t be used: the background is not plain white; the photo is smaller than the marketplace asks for; the photo is not the shape the marketplace asks for.',
    )
  })
})

describe('QA 2026-11-09: inbox detail tells the truth', () => {
  const PRODUCT = '0b1c2d3e-0000-4000-8000-000000000301'
  const TASK = '0b1c2d3e-0000-4000-8000-000000000401'
  const mkTask = (over: Record<string, unknown>) =>
    ({
      id: TASK,
      kind: 'missing_fact',
      question: 'Q',
      reason: 'R',
      expected_answer: { kind: 'text', max_length: 256 },
      suggestions: [],
      status: 'open',
      resume_from: 'generate',
      product_id: PRODUCT,
      created_at: '2026-11-07T09:00:00Z',
      updated_at: '2026-11-07T09:00:00Z',
      ...over,
    }) as never
  const showTask = (task: never, openIssues: Issue[] = []) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <InboxDetail
          selectedKey={`task:${TASK}`}
          items={[{ kind: 'task', id: TASK, at: '2026-11-07T09:00:00Z', task }]}
          pending={false}
          search={{}}
          products={{ map: new Map([[PRODUCT, { sku: 'RS-TS-202-L', title: 'Tee' }]]), pending: false }}
          openIssues={openIssues}
        />
      </TooltipProvider>
      </QueryClientProvider>,
    )

  it('a list error leaves the detail pane blank, never "Nothing needs you"', () => {
    render(
      <TooltipProvider>
        <InboxDetail selectedKey={undefined} items={[]} pending={false} error search={{}} products={{ map: new Map(), pending: false }} />
      </TooltipProvider>,
    )
    expect(screen.queryByTestId('inbox-detail-empty')).toBeNull()
    expect(screen.queryByTestId('inbox-detail-missing')).toBeNull()
  })

  it('an empty Inbox is said once, in the list pane: the detail pane stays quiet', () => {
    render(
      <TooltipProvider>
        <InboxDetail selectedKey={undefined} items={[]} pending={false} search={{}} products={{ map: new Map(), pending: false }} />
      </TooltipProvider>,
    )
    expect(screen.queryByTestId('inbox-detail-empty')).toBeNull()
    expect(screen.queryByText('Nothing needs you')).toBeNull()
  })

  it('a barcode question sends the seller to the product, with no fake answer form', () => {
    showTask(mkTask({ target_path: 'facts.identifier' }))
    expect(screen.queryByTestId('answer-soon')).toBeNull()
    expect(screen.queryByTestId('task-confirm')).toBeNull()
    expect(screen.getByTestId('task-add-barcode').getAttribute('href')).toBe('/products/$productId')
    expect(screen.getByTestId('identifier-how').textContent).toContain('EAN, UPC or GTIN')
    expect(screen.getByTestId('task-detail').textContent).not.toContain('facts.identifier')
  })

  it.each([
    ['facts.mrp', 'Add the mrp on the product. Give the amount in rupees.', 'Add the MRP', 'mrp', 'MRP', 'MRP'],
    ['facts.selling_price', 'Add the selling price on the product. Give the amount in rupees.', 'Add the selling price', 'selling_price', 'Selling price', 'selling price'],
  ])('a price question (%s) has one working button to the field, and no dead answer box', (target_path, question, label, field, name, said) => {
    // The server's own reason, with the fact's key as it writes it.
    const reason = `The marketplace needs the ${field.replace('_', ' ')} to list this product, and the system never guesses a product fact.`
    showTask(mkTask({ target_path, question, reason, blocking: true, expected_answer: { kind: 'money_inr' } }))
    const button = screen.getByTestId('task-add-price')
    expect(button.textContent).toBe(label)
    expect(button.getAttribute('href')).toBe('/products/$productId')
    expect(JSON.parse(button.getAttribute('data-search')!)).toEqual({ edit: field })
    expect(screen.getByTestId('price-how').textContent).toBe(`${label} on the product. This closes on its own once the listing is checked again.`)
    expect(screen.queryByTestId('answer-soon')).toBeNull()
    expect(screen.queryByTestId('task-confirm')).toBeNull()
    expect(screen.queryByRole('radio')).toBeNull()
    const pane = screen.getByTestId('task-detail').textContent
    expect(pane).toContain(`Tee · ${name}`)
    // The kind of task says nothing about what is affected.
    expect(pane).not.toContain('Missing fact')
    expect(screen.getByTestId('task-reason').textContent).toContain(`The marketplace needs the ${said} to list this product`)
    expect(pane).not.toMatch(/\bmrp\b/)
    expect(pane).toContain('This holds your listing back. Write the listing again after you add it.')
  })

  const mrpTask = () => mkTask({ target_path: 'facts.mrp', question: 'Add the mrp on the product.', blocking: true })
  /** The words a person sees: without the screen-reader-only text. */
  const visible = (el: HTMLElement) => {
    const copy = el.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.sr-only').forEach((n) => n.remove())
    return copy.textContent ?? ''
  }

  it('keeps Regenerate second while the price is missing', () => {
    productRead.value = { isPending: false, data: { mrp: null } }
    showTask(mrpTask())
    expect(screen.getByTestId('answer-regenerate').dataset.variant).toBe('secondary')
  })

  it('a price already saved: says so, and Regenerate is the main button', () => {
    productRead.value = { isPending: false, data: { mrp: '1999.00' } }
    showTask(mrpTask())
    expect(screen.getByTestId('price-how').textContent).toBe('The MRP is saved. Write the listing again to use it.')
    expect(screen.getByTestId('task-resume').textContent).toContain('This holds your listing back until it is written again.')
    expect(screen.getByTestId('task-detail').textContent).not.toContain('after you add it')
    const regenerate = screen.getByTestId('answer-regenerate')
    expect(regenerate.dataset.variant).toBe('primary')
    const link = screen.getByTestId('task-add-price')
    expect(link.textContent).toBe('Change the MRP')
    expect(JSON.parse(link.getAttribute('data-search')!)).toEqual({ edit: 'mrp' })
    expect(regenerate.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('tells an admin, who cannot regenerate, who does it', () => {
    role.can = () => false
    productRead.value = { isPending: false, data: { mrp: '1999.00' } }
    showTask(mrpTask())
    expect(screen.getByTestId('price-how').textContent).toBe('The MRP is saved. An owner, operator or reviewer asks Kuinn to write the listing again to use it.')
    expect(screen.getByTestId('task-open-product')).toBeTruthy()
  })

  it('a closed price question no longer says it holds the listing back', () => {
    productRead.value = { isPending: false, data: { mrp: '1999.00' } }
    showTask(mkTask({ target_path: 'facts.mrp', question: 'Add the mrp on the product.', blocking: true, status: 'cancelled' }))
    expect(screen.getByTestId('task-resume').textContent).not.toContain('holds your listing back')
    expect(screen.queryByTestId('price-how')).toBeNull()
  })

  it('asks for nothing until the product is read', () => {
    productRead.value = { isPending: true }
    showTask(mrpTask())
    expect(screen.getByTestId('price-task-loading')).toBeTruthy()
    expect(screen.queryByTestId('task-add-price')).toBeNull()
    expect(screen.getByTestId('task-resume').textContent).not.toMatch(/regenerate|write the listing again/i)
  })

  it('tells a reviewer in plain sight who sets the price, with no grey button and no Regenerate yet', () => {
    role.can = (action) => action === 'listing:regenerate'
    productRead.value = { isPending: false, data: { mrp: null } }
    showTask(mrpTask())
    expect(visible(screen.getByTestId('task-detail'))).toContain('An operator or owner sets the price on the product.')
    expect(screen.queryByTestId('task-add-price')).toBeNull()
    expect(screen.queryByTestId('answer-regenerate')).toBeNull()
    expect(screen.getByTestId('task-open-product').getAttribute('href')).toBe('/products/$productId')
    expect(screen.getByTestId('task-resume').textContent).not.toContain('after you add it')
  })

  it('a reviewer can regenerate once the price is saved', () => {
    role.can = (action) => action === 'listing:regenerate'
    productRead.value = { isPending: false, data: { mrp: '1999.00' } }
    showTask(mrpTask())
    expect(screen.getByTestId('answer-regenerate').dataset.variant).toBe('primary')
    expect(screen.queryByTestId('task-add-price')).toBeNull()
    expect(screen.getByTestId('task-open-product')).toBeTruthy()
  })

  describe('a question the Inbox cannot take', () => {
    const only = (...actions: string[]) => (role.can = (a) => actions.includes(a))
    const links = () => screen.getByTestId('task-detail').querySelectorAll('a')
    const noDeadControls = () => {
      const pane = screen.getByTestId('task-detail')
      expect(pane.textContent).not.toMatch(/coming soon/i)
      expect(screen.queryByRole('radio')).toBeNull()
      // The one button there may be writes the listing again.
      expect(pane.querySelector('button:not([data-testid="answer-regenerate"]), [aria-disabled="true"], [disabled]')).toBeNull()
    }

    it.each([
      ['facts.brand_name', 'brand_name', 'The brand name is set on the product.', 'Set the brand name'],
      ['facts.style_number', 'style_number', 'The style number is set on the product.', 'Set the style number'],
      ['facts.package_weight', 'package_weight', 'The package weight is set on the product, under Tax and shipping.', 'Set the package weight'],
      ['facts.package_dimensions', 'package_dimensions', 'The package dimensions are set on the product, under Tax and shipping.', 'Set the package dimensions'],
    ])('%s: one true sentence and one link to the product editor', (target_path, edit, says, label) => {
      showTask(mkTask({ target_path }))
      noDeadControls()
      expect(screen.getByTestId('fact-place').textContent).toBe(says)
      expect(links()).toHaveLength(1)
      const link = screen.getByRole('link', { name: label })
      expect(link.getAttribute('href')).toBe('/products/$productId')
      expect(JSON.parse(link.getAttribute('data-search')!)).toEqual({ edit })
      // The question stays open after a save on the product: the step after it is here too, second.
      expect(screen.getByTestId('answer-regenerate').dataset.variant).toBe('secondary')
      const line = screen.getByTestId('task-resume').textContent
      expect(line).toContain('Write the listing again once this is done.')
      expect(line).not.toContain('resumes')
    })

    it('a role that cannot edit products reads who sets it, and can still open the product', () => {
      only('listing:regenerate')
      showTask(mkTask({ target_path: 'facts.package_weight' }))
      noDeadControls()
      expect(screen.getByTestId('fact-place').textContent).toBe('An operator or owner sets the package weight on the product.')
      expect(links()).toHaveLength(1)
      expect(screen.getByTestId('task-open-product').textContent).toBe('Open product')
      expect(screen.getByTestId('answer-regenerate').dataset.variant).toBe('secondary')
    })

    it('a role that cannot write the listing again reads who can, with no button', () => {
      only('tenant:read')
      showTask(mkTask({ target_path: 'facts.package_weight' }))
      noDeadControls()
      expect(screen.getByTestId('fact-place').textContent).toBe(
        'An operator or owner sets the package weight on the product. An owner, operator or reviewer then writes the listing again.',
      )
      expect(screen.queryByTestId('answer-regenerate')).toBeNull()
    })

    it.each(['manufacturer', 'marketer', 'packer', 'importer'])('the %s is set once for the brand, for a role that may', (party) => {
      only('settings:manage')
      showTask(mkTask({ target_path: `facts.${party}` }))
      noDeadControls()
      expect(screen.getByTestId('fact-place').textContent).toBe(
        `The ${party} is set once for the brand, in Legal details${party === 'manufacturer' ? '' : ', under Other companies on the label'}. An owner, operator or reviewer then writes the listing again.`,
      )
      expect(links()).toHaveLength(1)
      expect(screen.getByRole('link', { name: `Set the ${party}` }).getAttribute('href')).toBe('/settings/compliance')
      // Only `settings:manage` here: no button for a role that may not write a listing.
      expect(screen.queryByTestId('answer-regenerate')).toBeNull()
    })

    it.each(['manufacturer', 'packer'])('after the %s is set for the brand, the step that uses it is here too, second', (party) => {
      only('settings:manage', 'listing:regenerate')
      const { unmount } = showTask(mkTask({ target_path: `facts.${party}` }))
      noDeadControls()
      expect(screen.getByRole('link', { name: `Set the ${party}` }).getAttribute('href')).toBe('/settings/compliance')
      expect(screen.getByTestId('task-resume').textContent).toContain('Write the listing again once this is done.')
      expect(screen.getByTestId('answer-regenerate').dataset.variant).toBe('secondary')
      unmount()
      // A question with no product has no listing to write.
      showTask(mkTask({ target_path: `facts.${party}`, product_id: null }))
      expect(screen.queryByTestId('answer-regenerate')).toBeNull()
    })

    it('an operator sets the manufacturer on the product, and reads who sets the importer', () => {
      only('product:import', 'listing:regenerate')
      const { unmount } = showTask(mkTask({ target_path: 'facts.manufacturer' }))
      expect(screen.getByTestId('fact-place').textContent).toBe('The manufacturer is set on the product, under Manufacturer. Turn on “Different for this product” there.')
      expect(screen.getByRole('link', { name: 'Set the manufacturer' }).getAttribute('href')).toBe('/products/$productId')
      unmount()
      showTask(mkTask({ target_path: 'facts.importer' }))
      noDeadControls()
      expect(screen.getByTestId('fact-place').textContent).toBe('An owner or admin sets the importer for the brand.')
    })

    it('the question names the Settings page by the name it has in the app', () => {
      showTask(mkTask({ target_path: 'facts.manufacturer', question: 'Add the manufacturer. Set it once for the brand in Settings > Compliance, or on this product.' }))
      expect(screen.getByTestId('task-question').textContent).toBe('Add the manufacturer. Set it once for the brand in Settings > Legal details, or on this product.')
    })

    it('a reviewer reads who sets the manufacturer', () => {
      only('listing:regenerate')
      showTask(mkTask({ target_path: 'facts.manufacturer' }))
      expect(screen.getByTestId('fact-place').textContent).toBe('An owner or admin sets the manufacturer for the brand. An operator can set it on the product.')
    })

    it.each([
      ['a fact with no field in Kuinn', { target_path: 'facts.net_quantity' }],
      ['a kind this build has no step for', { kind: 'approval_or_evidence', target_path: null, product_id: null }],
    ])('%s: says who can help, with a working address', (_, over) => {
      showTask(mkTask(over))
      noDeadControls()
      expect(screen.getByTestId('fact-place').textContent).toBe('This can’t be answered in the Inbox yet. Email support@kuinn.in for help.')
      expect(links()).toHaveLength(1)
      expect(links()[0]!.getAttribute('href')).toMatch(/^mailto:support@kuinn\.in/)
    })
  })

  it('a photo question with an open error behind it does not say it never blocks', () => {
    const photo = mkTask({ target_path: 'facts.attributes.color', image_id: '0b1c2d3e-0000-4000-8000-000000000501' })
    showTask(photo, [{ ...base, id: '0b1c2d3e-0000-4000-8000-000000000601', severity: 'error', human_task_id: TASK }])
    expect(screen.getByTestId('task-resume').textContent).toContain('This holds your listing back.')
    cleanup()
    showTask(photo)
    expect(screen.getByTestId('task-resume').textContent).toContain('doesn’t block your listing')
  })
})
