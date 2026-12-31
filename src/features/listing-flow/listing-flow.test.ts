import { describe, expect, it } from 'vitest'
import { failedJobRemedy, logEntries } from './agent-run'
import { clock, fieldLabel, findingText, isProductField, plainMessage, sellerFinding, withoutApiText } from './format'
import { applicableRules, claimFindings, dedupeFindings, currentFindings, fieldGate, findingGate, gateCounts, issueFindings, rollUpGates, ruleGate, type ErrorItem } from './gates'
import { mappingRows, payloadField } from './mapping'
import { externalIdFromUrl, liveProof, maskId } from './proof'
import { answeredAfter, approveAllTargets, approveBlockers, editToContent, sendBackItem, textWrittenAt, titleLimitWarning, validateEdit, validateSendBack } from './review-model'
import { runIsActive, runSteps } from './run-steps'
import { contentAuthor, listingActions, type AuditEvent, type Listing, type Submission, type ValidationSummary } from '@/features/listings/model'

const V1 = '0b1c2d3e-0000-4000-8000-0000000004a1'
const V0 = '0b1c2d3e-0000-4000-8000-0000000004a0'

const item = (over: Partial<ErrorItem> = {}): ErrorItem => ({
  auto_fixable: false,
  error_code: 'MISSING_ATTRIBUTE',
  field: 'attributes.fabric_type',
  message: 'fabric_type is required',
  retryable: false,
  severity: 'error',
  source: 'rules_engine',
  ...over,
})

const report = (errors: ErrorItem[]) => ({ attempts_used: 1, max_attempts: 3, retryable: false, schema_version: '1', status: errors.length ? ('failed' as const) : ('passed' as const), errors })

const validation = (errors: ErrorItem[], version = V1): ValidationSummary => ({
  blocking_count: errors.filter((e) => e.severity === 'error').length,
  warning_count: errors.filter((e) => e.severity === 'warning').length,
  listing_id: 'l1',
  listing_version_id: version,
  passed: !errors.some((e) => e.severity === 'error'),
  schema_version: '1',
  stages: [
    {
      attempt: 1,
      created_at: '2026-10-16T10:40:00Z',
      duration_ms: 12,
      listing_id: 'l1',
      listing_version_id: version,
      marketplace: 'amazon',
      passed: !errors.length,
      report: report(errors),
      rules_version: 3,
      schema_version: '1',
      source: 'rules_engine',
      tenant_id: 't',
    },
  ],
})

const baseListing = { status: 'needs_review', status_reason: null, marketplace_state: 'not_submitted', current_version_id: V1, marketplace: 'amazon' } as const

describe('gates', () => {
  it('places findings by code, then class, then field', () => {
    expect(findingGate(item({ error_code: 'PRICE_ABOVE_MRP', field: 'attributes.mrp' }))).toBe('commercial')
    expect(findingGate(item({ error_code: 'VALUE_NOT_ALLOWED', error_class: 'media_error', field: 'x' }))).toBe('media')
    expect(findingGate(item({ error_code: 'MISSING_ATTRIBUTE', error_class: 'missing_data', field: 'attributes.color' }))).toBe('attributes')
    expect(findingGate(item({ error_code: 'MISSING_ATTRIBUTE', field: 'attributes.price' }))).toBe('commercial')
    expect(findingGate(item({ error_code: 'UNSUPPORTED_CLAIM', field: 'content.bullets[3]' }))).toBe('content')
    expect(findingGate(item({ error_code: 'MARKETPLACE_UNKNOWN_ERROR', field: '', source: 'amazon_adapter' }))).toBe('submission')
  })

  it('maps rules and field paths to gates', () => {
    expect(ruleGate({ rule_type: 'image_requirement', field: 'images' })).toBe('media')
    expect(ruleGate({ rule_type: 'banned_terms', field: '*' })).toBe('content')
    expect(ruleGate({ rule_type: 'required_attribute', field: 'attributes.color' })).toBe('attributes')
    expect(fieldGate('category')).toBe('classification')
    expect(fieldGate('')).toBeNull()
  })

  it('keeps only enabled rules of the marketplace and category (or every category)', () => {
    const rules = [
      { marketplace: 'amazon', category: null, enabled: true },
      { marketplace: 'amazon', category: 'womens_tshirts', enabled: true },
      { marketplace: 'amazon', category: 'lamps', enabled: true },
      { marketplace: 'flipkart', category: null, enabled: true },
      { marketplace: 'amazon', category: null, enabled: false },
    ] as const
    expect(applicableRules(rules, 'amazon', 'womens_tshirts')).toHaveLength(2)
  })

  it('never says passed without a check on the current version', () => {
    const gates = rollUpGates({ listing: baseListing, validation: null, rules: [{ rule_type: 'max_length', field: 'content.title' }], preview: null })
    expect(gates.every((g) => g.state === 'unchecked')).toBe(true)
    const stale = rollUpGates({ listing: baseListing, validation: validation([], V0), rules: [{ rule_type: 'max_length', field: 'content.title' }], preview: null })
    expect(stale.find((g) => g.id === 'content')!.state).toBe('unchecked')
  })

  it('passes covered gates, blocks gates with errors, leaves uncovered gates unchecked', () => {
    const gates = rollUpGates({
      listing: baseListing,
      validation: validation([item(), item({ severity: 'warning', error_code: 'BANNED_TERM', field: 'content.title' })]),
      rules: [
        { rule_type: 'max_length', field: 'content.title' },
        { rule_type: 'image_requirement', field: 'images' },
        { rule_type: 'required_attribute', field: 'attributes.fabric_type' },
      ],
      preview: { errors: [], productType: 'SHIRT' },
    })
    const by = Object.fromEntries(gates.map((g) => [g.id, g.state]))
    expect(by).toMatchObject({
      attributes: 'blocked',
      content: 'warning',
      // image_requirement is stored but never evaluated by the backend, so it is no evidence.
      media: 'unchecked',
      classification: 'passed',
      identity: 'unchecked',
      compliance: 'unchecked',
      commercial: 'unchecked',
      submission: 'unchecked',
    })
    expect(gateCounts(gates)).toMatchObject({ passed: 1, blocked: 1, warning: 1, total: 9 })
  })

  const media = (input: Partial<Parameters<typeof rollUpGates>[0]>) =>
    rollUpGates({ listing: baseListing, validation: validation([]), rules: null, preview: null, ...input }).find((g) => g.id === 'media')!

  it('blocks media when the listing has no image, naming the marketplace', () => {
    for (const name of ['Amazon', 'Flipkart']) {
      const g = media({ imageCount: 0, marketplaceName: name, rules: [{ rule_type: 'image_requirement', field: 'images' }] })
      expect(g.state).toBe('blocked')
      expect(g.findings).toEqual([])
      expect(g.note).toBe(`Add at least one photo. ${name} needs a main photo.`)
    }
    expect(media({ imageCount: 0 }).note).toBe('Add at least one photo. The marketplace needs a main photo.')
  })

  it('folds the open blocking issues the server counts into the gates (prod demo 9 Nov)', () => {
    // three failed stored photo checks: the header said "Needs you · 3 to fix", Review "0 need you"
    const photo = (code: string, over: Record<string, unknown> = {}) => ({
      status: 'open' as const,
      severity: 'error' as const,
      listing_version_id: V1,
      field_path: 'images[0]',
      error_code: 'IMAGE_NON_COMPLIANT' as const,
      error_class: 'media_error' as const,
      source: 'vision_model' as const,
      message: `image check failed: ${code}`,
      plain_message: null,
      marketplace_code: code,
      auto_fixable: false,
      ...over,
    })
    const rows = [
      photo('BACKGROUND_OFF'),
      photo('RESOLUTION_LOW', { listing_version_id: null }),
      photo('WRONG_ASPECT'),
      photo('OLD', { listing_version_id: V0 }), // an older version's row is history
      photo('WARN', { severity: 'warning' }), // a warning never blocks
      photo('SHUT', { status: 'resolved' }),
    ]
    const issues = issueFindings(rows as never, V1)
    expect(issues.map((i) => i.raw_code)).toEqual(['BACKGROUND_OFF', 'RESOLUTION_LOW', 'WRONG_ASPECT'])
    const g = media({ imageCount: 1, issues })
    expect(g).toMatchObject({ state: 'blocked', note: '3 blocking issues' })
    const gates = rollUpGates({ listing: baseListing, validation: validation([]), rules: null, preview: null, imageCount: 1, issues })
    expect(gateCounts(gates).blocked).toBe(1)
    // the same gap from the rules run and an issue counts once
    const twice = rollUpGates({
      listing: baseListing,
      validation: validation([item({ field: 'images[0]', error_code: 'IMAGE_NON_COMPLIANT' })]),
      rules: null,
      preview: null,
      issues: issueFindings([photo('X', { raw_code: undefined })] as never, V1),
    })
    expect(twice.find((x) => x.id === 'media')!.findings).toHaveLength(1)
  })

  it.each(['health', 'monitor'])('a serious %s issue never makes a check read as blocked: it stops no approval', (source) => {
    const row = { status: 'open', severity: 'error', listing_version_id: V1, field_path: 'title', error_code: 'TITLE_KEYWORD_STUFFING', error_class: 'validation', message: 'Fix the title.', source }
    const other = { ...row, source: 'vision_model' }
    expect(issueFindings([row, other] as never, V1).map((i) => i.source)).toEqual(['vision_model'])
    const gates = rollUpGates({ listing: baseListing, validation: validation([]), rules: null, preview: null, imageCount: 1, issues: issueFindings([row] as never, V1) })
    expect(gateCounts(gates).blocked).toBe(0)
  })

  it('offers Regenerate on Review for a fact answered after the version was written', () => {
    const t = (over: Record<string, unknown>) => ({ kind: 'missing_fact' as const, product_id: 'p1', answered_at: '2026-11-09T10:00:00Z', ...over })
    expect(answeredAfter([t({})], 'p1', '2026-11-09T09:00:00Z')).toBe(true)
    expect(answeredAfter([t({})], 'p1', '2026-11-09T11:00:00Z')).toBe(false) // a newer version uses it
    expect(answeredAfter([t({ product_id: 'p2' })], 'p1', '2026-11-09T09:00:00Z')).toBe(false)
    expect(answeredAfter([t({ kind: 'image_replacement' })], 'p1', '2026-11-09T09:00:00Z')).toBe(false)
    expect(answeredAfter([t({ answered_at: null })], 'p1', '2026-11-09T09:00:00Z')).toBe(false)
    expect(answeredAfter([t({})], 'p1', null)).toBe(false)
  })

  it('counts the text from the last version that is not a hand edit', () => {
    const v = (id: string, origin: 'generation' | 'regeneration' | 'edit' | 'import', created_at: string) => ({ id, origin, created_at })
    const [t1, t2, t3] = ['2026-11-09T09:00:00Z', '2026-11-09T10:00:00Z', '2026-11-09T11:00:00Z'] as const
    const at = (current: string, created_at: string | null = null) => ({ current_version_id: current, content: { created_at } })
    const edited = [v('v2', 'edit', t2), v('v1', 'generation', t1)]
    expect(textWrittenAt(at('v2'), edited)).toBe(t1)
    expect(textWrittenAt(at('v2', t2), edited)).toBe(t1)
    expect(textWrittenAt(at('v3'), [v('v3', 'edit', t3), ...edited])).toBe(t1)
    expect(textWrittenAt(at('v3', t3), [v('v3', 'regeneration', t3), ...edited])).toBe(t3)
    expect(textWrittenAt(at('v2'), [v('v2', 'edit', t2), v('v1', 'import', t1)])).toBe(t1)
    // The list is behind the listing: a new text by Kuinn brings its time, a new edit brings none.
    expect(textWrittenAt(at('v3', t3), edited)).toBe(t3)
    expect(textWrittenAt(at('v3'), edited)).toBe(t1)
    // Only edits loaded: no answer counts as unused unless it is newer than all of them began.
    expect(textWrittenAt(at('v9'), [v('v9', 'edit', t3), v('v8', 'edit', t2)])).toBe(t2)
    // No list to read: the listing's own time, as before.
    expect(textWrittenAt(at('v1', t1), [])).toBe(t1)
    expect(textWrittenAt(at('v2'), [])).toBeNull()
  })

  it('passes media only on a vision check of the current version', () => {
    const withVision = (version = V1): ValidationSummary => {
      const v = validation([])
      return { ...v, stages: [...v.stages!, { ...v.stages![0]!, listing_version_id: version, source: 'vision_model' }] }
    }
    expect(media({ imageCount: 2, validation: withVision() })).toMatchObject({ state: 'passed', note: 'Passed the photo checks.' })
    expect(media({ imageCount: 2, validation: withVision(V0) }).state).toBe('unchecked')
    expect(media({ imageCount: 2 })).toMatchObject({ state: 'unchecked', note: 'Not checked yet.' })
    expect(media({ imageCount: null, validation: withVision() }).state).toBe('unchecked')
    expect(media({ imageCount: 2, rules: [{ rule_type: 'image_requirement', field: 'images' }] }).state).toBe('unchecked')
  })

  it('still blocks media on an image finding', () => {
    const v = validation([item({ error_code: 'IMAGE_NON_COMPLIANT', field: 'images[0]' })])
    expect(media({ imageCount: 2, validation: v }).state).toBe('blocked')
  })

  it('never passes a gate from a rule type the backend does not evaluate', () => {
    for (const rule_type of ['fact_source', 'fact_backed_attribute'] as const) {
      const gates = rollUpGates({ listing: baseListing, validation: validation([]), rules: [{ rule_type, field: 'attributes.x' }], preview: null })
      expect(gates.find((g) => g.id === 'attributes')!.state).toBe('unchecked')
    }
  })

  it('decides submission from the marketplace', () => {
    const g = (over: Partial<typeof baseListing> | Record<string, unknown>) =>
      rollUpGates({ listing: { ...baseListing, ...over } as typeof baseListing, validation: null, rules: null, preview: null }).find((x) => x.id === 'submission')!.state
    expect(g({ status: 'published', marketplace_state: 'live' })).toBe('passed')
    expect(g({ status: 'published', marketplace_state: 'processing' })).toBe('working')
    expect(g({ status: 'failed', status_reason: 'marketplace_rejected' })).toBe('blocked')
  })

  it('reads findings only from the current version and finds claims', () => {
    expect(currentFindings(validation([item()]), V0).checked).toBe(false)
    const cur = currentFindings(validation([item(), item({ error_code: 'UNSUPPORTED_CLAIM' })]), V1)
    expect(cur.findings).toHaveLength(2)
    expect(claimFindings(cur.findings)).toHaveLength(1)
  })
})

describe('run steps', () => {
  const job = (over: Record<string, unknown> = {}) => ({ kind: 'listing_generate' as const, status: 'running' as const, stage: null, ...over })
  const states = (s: ReturnType<typeof runSteps>) => s.map((x) => `${x.id}:${x.state}`)

  it('follows the generation stage while the job runs', () => {
    const s = runSteps({ job: job({ stage: 'keyword_agent' }), listing: { ...baseListing, status: 'generating' } as Listing })
    expect(states(s)).toEqual(['understand:done', 'write:now', 'check:todo', 'approve:todo', 'submit:todo', 'live:todo'])
    expect(s[1]!.sub).toBe('Choosing search terms…')
    // Past tense only once a step is done: the step in progress and the ones after it read as tasks.
    expect(s.map((x) => x.label)).toEqual([
      'Understood the product',
      'Write title and key features',
      'Check before sending',
      'Your approval',
      'Send to the marketplace',
      'Confirm live',
    ])
    expect(runSteps({ job: job({ status: 'queued' }), listing: null })[0]).toMatchObject({ state: 'now', sub: 'Waiting to start…' })
  })

  it('says a generation past the brand cap waits for a free slot, then follows it once promoted (B19)', () => {
    const listing = { ...baseListing, status: 'generating' } as Listing
    expect(runSteps({ job: job({ status: 'queued', waiting_for_slot: true }), listing })[0]).toMatchObject({ state: 'now', sub: 'Waiting for a free slot' })
    expect(runSteps({ job: job({ status: 'queued', waiting_for_slot: false }), listing })[0]).toMatchObject({ sub: 'Waiting to start…' })
    expect(runSteps({ job: job({ stage: 'content_agent', waiting_for_slot: false }), listing })[1]).toMatchObject({ state: 'now', sub: 'Writing the title, key features and description…' })
  })

  it('stops at approval after generation (approval is always on)', () => {
    const s = runSteps({ job: job({ status: 'succeeded', stage: 'quality_check' }), listing: { ...baseListing, status: 'needs_review' } as Listing, validation: { blocking: 0, warnings: 2 } })
    expect(states(s).slice(0, 4)).toEqual(['understand:done', 'write:done', 'check:done', 'approve:needs-you'])
    expect(s[2]!.sub).toBe('2 warnings to read')
  })

  it('marks the failed stage when the job fails', () => {
    const s = runSteps({ job: job({ status: 'failed', stage: 'validate_rules' }), listing: { ...baseListing, status: 'failed', status_reason: 'generation_failed' } as Listing })
    expect(s.find((x) => x.id === 'check')!.state).toBe('failed')
  })

  it('only marks live done with the same proof the Live screen needs', () => {
    const pub = (ms: string, liveConfirmed = false) =>
      runSteps({ job: { kind: 'listing_publish', status: 'succeeded', stage: null }, listing: { ...baseListing, status: 'published', marketplace_state: ms } as Listing, liveConfirmed })
    expect(pub('processing').find((x) => x.id === 'live')!.state).toBe('now')
    expect(pub('live', true).every((x) => x.state === 'done')).toBe(true)
    expect(pub('live', true).map((x) => x.label)).toEqual(['Understood the product', 'Wrote title and key features', 'Checked', 'Approved', 'Sent', 'Confirmed live'])
    expect(pub('live').find((x) => x.id === 'live')).toMatchObject({ state: 'now', sub: 'Amazon reports it live. Kuinn can’t confirm it yet' })
    expect(pub('rejected').find((x) => x.id === 'submit')!.state).toBe('failed')
  })

  it('an update of a live listing: sent is all that is said of it, never that it was confirmed', () => {
    const steps = runSteps({ job: { kind: 'listing_publish', status: 'succeeded', stage: null }, listing: { ...baseListing, status: 'published', marketplace_state: 'live' } as Listing, updated: true })
    expect(steps.every((x) => x.state === 'done')).toBe(true)
    expect(steps.at(-1)).toMatchObject({ label: 'Live', sub: 'Your update was sent. Amazon can take some time to show it.' })
    expect(JSON.stringify(steps)).not.toMatch(/confirm/i)
  })

  it('is not Working while it waits for a person or the marketplace', () => {
    const done = { kind: 'listing_generate' as const, status: 'succeeded' as const, stage: 'quality_check' as const }
    expect(runIsActive({ job: done, listing: { ...baseListing, status: 'validated' } as Listing })).toBe(false)
    expect(runIsActive({ job: { kind: 'listing_publish', status: 'succeeded', stage: null }, listing: { ...baseListing, status: 'published', marketplace_state: 'processing' } as Listing })).toBe(false)
    expect(runIsActive({ job: job({ stage: 'content_agent' }), listing: { ...baseListing, status: 'generating' } as Listing })).toBe(true)
    expect(runIsActive({ job: { kind: 'listing_publish', status: 'running', stage: null }, listing: { ...baseListing, status: 'publishing' } as Listing })).toBe(true)
  })

  it('sends a rejected listing back to approval', () => {
    const s = runSteps({ job: null, listing: { ...baseListing, status: 'blocked', status_reason: 'rejected' } as Listing })
    expect(s.find((x) => x.id === 'approve')).toMatchObject({ state: 'needs-you', sub: 'Sent back by a reviewer' })
  })
})

describe('live proof', () => {
  const sub = (over: Partial<Submission> = {}): Submission => ({
    attempt: 1,
    created_at: '2026-10-16T10:42:00Z',
    id: 's1',
    listing_version_id: V1,
    operation: 'create',
    outcome: 'live',
    requested_by_user_id: 'u',
    sent_at: '2026-10-16T10:42:00Z',
    resolved_at: '2026-10-16T10:51:00Z',
    items: [
      { listing_item_id: 'i1', marketplace_state: 'live', seller_sku: 'FSH-TEE-001-S' },
      { listing_item_id: 'i2', marketplace_state: 'live', seller_sku: 'FSH-TEE-001-M' },
    ],
    ...over,
  })

  it('reads the ID from the link the backend builds', () => {
    expect(externalIdFromUrl('https://www.amazon.in/dp/B0C9X12345')).toBe('B0C9X12345')
    expect(externalIdFromUrl('https://www.flipkart.com/p/itm1')).toBeNull()
    expect(maskId('B0C9X12345')).toBe('B0C9X••••')
  })

  it('says live only with state, ID and confirmation time', () => {
    const l = { status: 'published', marketplace_state: 'live', live_url: 'https://www.amazon.in/dp/B0C9X12345' } as const
    const ok = liveProof(l, null, [sub()])
    expect(ok.state).toBe('live')
    expect(ok.variants).toEqual({ live: 2, total: 2 })
    expect(liveProof({ ...l, live_url: null }, null, [sub()]).state).toBe('unconfirmed')
    expect(liveProof(l, null, [sub({ outcome: 'accepted', resolved_at: null })]).state).toBe('unconfirmed')
    expect(liveProof({ ...l, marketplace_state: 'processing' }, null, [sub({ outcome: 'accepted' })]).state).toBe('waiting')
  })

  it('says partly live instead of waiting when only some variants are live', () => {
    const l = { status: 'published', marketplace_state: 'partially_live', live_url: null } as const
    const p = liveProof(l, null, [
      sub({ outcome: 'accepted', resolved_at: null, items: [
        { listing_item_id: 'i1', marketplace_state: 'live', seller_sku: 'A' },
        { listing_item_id: 'i2', marketplace_state: 'rejected', seller_sku: 'B' },
      ] }),
    ])
    expect(p.state).toBe('partial')
    expect(p.variants).toEqual({ live: 1, total: 2 })
  })

  it('prefers the fresher status endpoint and handles never-sent listings', () => {
    const l = { status: 'approved', marketplace_state: 'not_submitted', live_url: null } as const
    expect(liveProof(l, null, []).state).toBe('not-sent')
    expect(liveProof(l, { status: 'published', marketplace_state: 'rejected' }, [sub({ outcome: 'rejected' })]).state).toBe('problem')
  })

  it('a refused or failed send reads as a problem, never as waiting for the marketplace', () => {
    // What a refusal leaves: nothing on the marketplace, and `blocked` when a person must act.
    const l = { status: 'blocked', marketplace_state: 'not_submitted', live_url: null } as const
    const refused = sub({ outcome: 'rejected' })
    expect(liveProof(l, null, [refused])).toMatchObject({ state: 'problem', refused: 'rejected' })
    expect(liveProof(l, null, [sub({ outcome: 'error' })])).toMatchObject({ state: 'problem', refused: 'error' })
    // Edited since, and not sent again.
    expect(liveProof({ ...l, status: 'validated' }, null, [refused]).state).toBe('problem')
    // Being sent again, still unanswered, or an earlier send is still with the marketplace.
    expect(liveProof({ ...l, status: 'publishing' }, null, [refused]).state).toBe('waiting')
    expect(liveProof(l, null, [sub({ outcome: 'pending', resolved_at: null }), refused]).state).toBe('waiting')
    expect(liveProof({ ...l, marketplace_state: 'processing' }, null, [refused]).state).toBe('waiting')
    // A refused change leaves the live listing live.
    expect(liveProof({ status: 'blocked', marketplace_state: 'live', live_url: 'https://www.amazon.in/dp/B0C9X12345' }, null, [refused, sub()]).state).toBe('live')
  })

  it('says live but not buyable for a published, inactive listing, with its ASIN (SI9)', () => {
    const l = { status: 'published', marketplace_state: 'inactive', live_url: null, external_id: 'B0C9X12345' } as const
    const p = liveProof(l, null, [sub({ outcome: 'accepted', resolved_at: null })])
    expect(p.state).toBe('not-buyable')
    expect(p.externalId).toBe('B0C9X12345')
    // Without SI9 the ID still comes from the link.
    expect(liveProof({ ...l, external_id: undefined, live_url: 'https://www.amazon.in/dp/B0AAAAAAAA' }, null, []).externalId).toBe('B0AAAAAAAA')
    // An open problem is why it is not sold: a problem, not something that clears by itself.
    expect(liveProof({ ...l, display_state: 'needs_you' }, null, []).state).toBe('problem')
    // Inactive while blocked is still a problem.
    expect(liveProof({ ...l, status: 'blocked' }, null, []).state).toBe('problem')
  })
})

describe('approve gate (SI9, SI10)', () => {
  const base = {
    listing: { status: 'validated', status_reason: null, current_version_id: V1, approved_version_id: null },
    validation: { passed: true, listing_version_id: V1 },
    can: () => true,
    publishBuilt: true,
  } as const

  it('follows the server’s can_approve and approve_hint over the history guess', () => {
    expect(listingActions({ ...base, maker: 'edited', canApprove: true }).approve.enabled).toBe(true)
    const own = listingActions({ ...base, canApprove: false, approveHint: 'own_work' }).approve
    expect(own).toMatchObject({ enabled: false, reason: 'You made this version, so a teammate approves it.' })
    expect(listingActions({ ...base, canApprove: false, approveHint: 'no_other_approver' }).approve.reason).toMatch(/Invite one in Team/)
    // No reason sent: this version was approved once, and no version is approved twice.
    expect(listingActions({ ...base, canApprove: false, approveHint: null }).approve.reason).toBe('This version was approved before. Edit the text to make a new one.')
  })

  it('tells an owner alone how to unblock: owner approval or a reviewer (ADR-0031)', () => {
    expect(listingActions({ ...base, canApprove: false, approveHint: 'owner_can_enable' }).approve).toMatchObject({
      enabled: false,
      reason: 'You made this version. Turn on owner approval in Settings, or invite a reviewer.',
    })
    // With owner approval on, the server answers can_approve: true, even over the history guess.
    expect(listingActions({ ...base, maker: 'edited', canApprove: true }).approve.enabled).toBe(true)
  })

  it('falls back to the history when the backend sends no can_approve', () => {
    expect(listingActions({ ...base, maker: 'edited', canApprove: null }).approve.enabled).toBe(false)
    expect(listingActions({ ...base, maker: null }).approve.enabled).toBe(true)
  })

  it('reads the blocking items from a refused approve', () => {
    const warn = item({ severity: 'warning', field: 'title', message: 'Long title' })
    const block = item({ field: 'attributes.department', message: 'Department is required' })
    const res = {
      items: [
        {
          listing_id: 'l1',
          http_status: 422,
          error: { ...report([warn, block]), error_code: 'VALIDATION_FAILED' as const },
        },
        { listing_id: 'l2', http_status: 200 },
      ],
    }
    expect(approveBlockers(res, 'l1')).toEqual([block, warn])
    expect(approveBlockers(res, 'l2')).toBeNull()
  })
})

describe('mapping rows', () => {
  it('matches marketplace fields by name only and flags rows with findings first', () => {
    const rows = mappingRows({
      attributes: { color: 'Jet Black', fabric_type: '95% cotton', sleeve: 'short' },
      payload: { productType: 'SHIRT', attributes: { color: [{ value: 'Black', marketplace_id: 'X' }], item_name: [{ value: 'T' }] } },
      rules: [
        { field: 'attributes.color', rule_type: 'required_attribute' },
        { field: 'attributes.fabric_type', rule_type: 'required_attribute' },
        { field: 'attributes.size', rule_type: 'conditional_required' },
      ],
      findings: [item()],
      checked: true,
    })
    expect(rows.map((r) => r.key)).toEqual(['fabric_type', 'color', 'size', 'sleeve'])
    expect(rows[0]).toMatchObject({ state: 'blocked', rule: 'Required', marketplaceField: null })
    expect(rows[1]).toMatchObject({ state: 'passed', marketplaceField: { name: 'color', value: 'Black' } })
    expect(rows[2]).toMatchObject({ yourValue: null, rule: 'Conditional' })
    expect(rows[3]).toMatchObject({ rule: 'No rule', state: 'unchecked' })
  })

  it('is unchecked without a validation on this version', () => {
    const rows = mappingRows({ attributes: { color: 'Black' }, payload: undefined, rules: [], findings: [], checked: false })
    expect(rows[0]!.state).toBe('unchecked')
  })

  it('formats measurement payloads', () => {
    expect(payloadField({ attributes: { item_weight: [{ value: 250, unit: 'grams' }] } }, 'item_weight')).toEqual({ name: 'item_weight', value: '250 grams' })
  })
})

describe('review rules', () => {
  it('needs a reason and a note to send back, and builds a reject item', () => {
    expect(validateSendBack({ reason: '', note: ' ', rewrite: true })).toEqual({ reason: 'Choose a reason.', note: 'Write what should change.' })
    expect(validateSendBack({ reason: 'poor_quality', note: 'x'.repeat(2001), rewrite: false }).note).toMatch(/2,000/)
    expect(sendBackItem({ id: 'l1', current_version_id: V1 }, { reason: 'inaccurate_fact', note: ' Fabric is wrong ', rewrite: true })).toEqual({
      listing_id: 'l1',
      listing_version_id: V1,
      decision: 'reject',
      reason_code: 'inaccurate_fact',
      feedback: 'Fabric is wrong',
      regenerate: true,
    })
  })

  it('validates the edit like ListingContent', () => {
    expect(validateEdit({ title: '', bullets: '\n', description: '' })).toEqual({
      title: 'Write a title.',
      bullets: 'Write at least one key feature, one per line.',
      description: 'Write a description.',
    })
    expect(validateEdit({ title: 'T', bullets: Array.from({ length: 11 }, (_, i) => `b${i}`).join('\n'), description: 'd' }).bullets).toBe('Use 10 key features or fewer.')
    expect(editToContent({ title: ' T ', bullets: 'a\n\n b ', description: ' d ' })).toEqual({ title: 'T', bullets: ['a', 'b'], description: 'd' })
  })

  it('counts code points like the backend and refuses stray control characters', () => {
    // 2,000 emoji is 2,000 code points (4,000 UTF-16 units): still a valid note.
    expect(validateSendBack({ reason: 'poor_quality', note: '\u{1F642}'.repeat(2000), rewrite: true }).note).toBeUndefined()
    expect(validateSendBack({ reason: 'poor_quality', note: 'Fix\u0000this', rewrite: true }).note).toMatch(/control character/)
    // Line breaks and tabs are ordinary text in a note.
    expect(validateSendBack({ reason: 'poor_quality', note: 'Line one\n\tLine two', rewrite: true })).toEqual({})
    expect(validateEdit({ title: '\u{1F642}'.repeat(500), bullets: 'राहुल का कुर्ता', description: 'd' })).toEqual({})
    expect(validateEdit({ title: 'x'.repeat(501), bullets: 'a', description: 'd' }).title).toBe('Shorten the title to 500 characters or fewer.')
    expect(validateEdit({ title: 'T', bullets: `ok\n${'b'.repeat(1001)}`, description: 'd' }).bullets).toBe('Shorten key feature 2 to 1,000 characters or fewer.')
    expect(validateEdit({ title: 'T', bullets: 'a', description: 'd'.repeat(5001) }).description).toMatch(/5,000 characters or fewer/)
    expect(validateEdit({ title: 'T\u0007', bullets: 'a', description: 'd' }).title).toMatch(/control character/)
  })

  it('approves all only validated listings, and only with two or more', () => {
    const row = (id: string, status: Listing['status']) => ({ id, status, status_reason: null, current_version_id: `${id}v`, approved_version_id: null, marketplace: 'amazon' as const })
    expect(approveAllTargets([row('a', 'validated')])).toEqual([])
    expect(approveAllTargets([row('a', 'validated'), row('b', 'validated'), row('c', 'needs_review')]).map((r) => r.id)).toEqual(['a', 'b'])
  })
})

describe('agent log', () => {
  const ev = (over: Partial<AuditEvent>): AuditEvent => ({
    action: 'listing.approved',
    actor_type: 'user',
    actor_user_id: 'me',
    entity_id: 'l1',
    entity_type: 'listing',
    id: 'e1',
    occurred_at: '2026-10-16T10:45:00Z',
    ...over,
  })
  it('merges history with the job start and end, newest first', () => {
    const out = logEntries(
      [ev({}), ev({ id: 'e2', action: 'listing.rejected', actor_user_id: 'other', occurred_at: '2026-10-16T10:44:00Z', reason: 'off_brand_voice' })],
      { job_id: 'j', kind: 'listing_generate', status: 'failed', started_at: '2026-10-16T10:38:00Z', finished_at: '2026-10-16T10:39:00Z', error: report([item({ message: 'Model timed out' })]) },
      'me',
    )
    expect(out.map((e) => e.id)).toEqual(['e1', 'e2', 'j:end', 'j:start'])
    expect(out[0]!.text).toBe('Approved by you.')
    expect(out[1]).toMatchObject({ tone: 'need', text: 'Rejected by a teammate. Reason: Off-brand voice.' })
    expect(out[2]).toMatchObject({ tone: 'bad', text: 'Writing failed. Model timed out' })
  })
  it('shows the reviewer note and drops internal reasons', () => {
    const out = logEntries(
      [
        ev({ id: 'r', action: 'listing.rejected', reason: 'inaccurate_fact', after: { status: 'blocked', note: 'The fabric is linen, not cotton.' } }),
        ev({ id: 'f', action: 'listing.auto_fixed', actor_type: 'system', reason: '[reformat content.title v1 a863fddbec2b1e22->89ed92f714419dba]', occurred_at: '2026-10-16T10:44:00Z' }),
        ev({ id: 'p', action: 'listing.publish_requested', reason: 'publish', occurred_at: '2026-10-16T10:43:00Z' }),
      ],
      { job_id: 'j', kind: 'listing_generate', status: 'succeeded', started_at: null, finished_at: null, error: null },
      'me',
    )
    expect(out[0]!.text).toBe('Rejected by you. Reason: Inaccurate fact. Note: “The fabric is linen, not cotton.”')
    expect(out[1]!.text).toBe('Fixed automatically by Kuinn.')
    expect(out[2]!.text).toBe('Asked to send by you.')
  })
})

describe('field label', () => {
  it('names finding and claim paths in plain words', () => {
    expect(fieldLabel('content.title')).toBe('Title')
    expect(fieldLabel('content.bullets')).toBe('Key features')
    expect(fieldLabel('content.bullets[0]')).toBe('Key feature 1')
    expect(fieldLabel('content.bullets[3]')).toBe('Key feature 4')
    expect(fieldLabel('content.description')).toBe('Description')
    expect(fieldLabel('keywords.search_terms')).toBe('Search terms')
    expect(fieldLabel('attributes.fabric_type')).toBe('Fabric type')
    expect(fieldLabel('images[1]')).toBe('Image 2')
    expect(fieldLabel('category')).toBe('Category')
    expect(fieldLabel('variants.size_map')).toBe('Variants size map')
    expect(fieldLabel('')).toBe('The listing')
  })
})

describe('clock', () => {
  it('shows the time today and the date otherwise', () => {
    const now = new Date('2026-10-16T12:00:00')
    expect(clock(new Date('2026-10-16T10:42:00').toISOString(), now)).toBe('10:42')
    expect(clock(new Date('2026-10-14T10:42:00').toISOString(), now)).toMatch(/14 Oct.*10:42/)
    expect(clock(null)).toBe('')
  })
})

describe('content author', () => {
  const ev = (action: string, after?: Record<string, unknown>): AuditEvent => ({
    action,
    actor_type: 'user',
    actor_user_id: 'u',
    entity_id: 'l1',
    entity_type: 'listing',
    id: action,
    occurred_at: '2026-10-16T10:45:00Z',
    ...(after ? { after } : {}),
  })
  it('lets the newest edit or regeneration decide, not the copied confidence score', () => {
    expect(contentAuthor([])).toBe('agent')
    expect(contentAuthor([ev('listing.approved'), ev('listing.edited')])).toBe('team')
    expect(contentAuthor([ev('listing.regenerate_requested'), ev('listing.edited')])).toBe('agent')
    expect(contentAuthor([ev('listing.rejected', { status: 'generating' }), ev('listing.edited')])).toBe('agent')
    expect(contentAuthor([ev('listing.rejected', { status: 'blocked' }), ev('listing.edited')])).toBe('team')
    expect(contentAuthor([ev('listing.approved')], false)).toBe('unknown')
    expect(contentAuthor(undefined)).toBe('unknown')
    // brought in from Amazon: Kuinn did not write its first text
    expect(contentAuthor([ev('listing.approved'), ev('listing.adopted')])).toBe('unknown')
    expect(contentAuthor([ev('listing.edited'), ev('listing.adopted')])).toBe('team')
    expect(contentAuthor([ev('listing.regenerate_requested'), ev('listing.adopted')])).toBe('agent')
  })
})

describe('failed job remedy', () => {
  const on = { show: true, enabled: true }
  const off = { show: false, enabled: false }
  const acts = (o: Partial<Record<'retryFields' | 'publish' | 'regenerate', typeof on>> = {}) => ({
    retryFields: off,
    regenerate: on,
    ...o,
    publish: { ...(o.publish ?? off), label: 'Publish again' },
  })
  it('never offers a regeneration for a failed publish or status check', () => {
    expect(failedJobRemedy('listing_generate', acts())).toBe('regenerate')
    expect(failedJobRemedy('listing_publish', acts({ retryFields: on }))).toBe('retry-fields')
    expect(failedJobRemedy('listing_publish', acts({ publish: on }))).toBe('publish')
    expect(failedJobRemedy('listing_publish', acts())).toBe('status')
    expect(failedJobRemedy('listing_status_sync', acts({ publish: on }))).toBe('status')
    // Nothing was new in this version: the same one would stop again.
    expect(failedJobRemedy('listing_publish', acts({ publish: on, retryFields: on }), { nothingNew: true })).toBe('status')
    expect(failedJobRemedy('listing_publish', acts({ publish: on, retryFields: on }), { nothingNew: false })).toBe('publish')
  })
})

describe('title limit in the editor', () => {
  it('warns at the marketplace limit, before the save is blocked', () => {
    expect(titleLimitWarning('x'.repeat(231), 'amazon', 'Amazon')).toBe('Amazon allows 200 characters. Shorten the title, or this version will be blocked by the checks.')
    expect(titleLimitWarning('x'.repeat(200), 'amazon', 'Amazon')).toBeNull()
    expect(titleLimitWarning('x'.repeat(151), 'flipkart', 'Flipkart')).toMatch(/150 characters/)
  })
})

describe('one problem, one finding', () => {
  it('drops a second report of the same field and code', () => {
    const f = (source: string) => ({ field: 'attributes.color', error_code: 'MISSING_ATTRIBUTE', source }) as never
    expect(dedupeFindings([f('rules_engine'), f('schema')])).toHaveLength(1)
  })
  it('speaks to the seller: sentence case, no agent guidance, "sent" only for a marketplace answer', () => {
    const t = findingText({ message: 'the color attribute is required for this category', suggestion: 'Set attributes.color from the product data.', source: 'rules_engine', value_submitted: 'Indigo' })
    expect(t).toEqual({ message: 'The color attribute is required for this category.', suggestion: null, value: 'value “Indigo”' })
    expect(findingText({ message: 'x', source: 'amazon_adapter', value_submitted: 'Indigo' }).value).toBe('sent “Indigo”')
  })
  it('names a field in plain words, never by its key', () => {
    const t = findingText({ message: 'selling_price is required to list the item for sale on Amazon', suggestion: 'Add selling_price on the product', source: 'amazon_adapter' })
    expect(t.message).toBe('Selling price is required to list the item for sale on Amazon.')
    expect(t.suggestion).toBe('Add Selling price on the product')
  })
})

describe('plainMessage', () => {
  it('names raw field keys in the product form words (prod QA 9 Nov)', () => {
    expect(plainMessage('country_of_origin is required')).toBe('Country of origin is required')
    expect(plainMessage('attributes.selling_price must be at most mrp')).toBe('Selling price must be at most MRP')
    expect(plainMessage('fit_type is missing')).toBe('Fit type is missing')
    expect(plainMessage('The title is too long.')).toBe('The title is too long.')
    // The same words as the health page (recommendationText).
    expect(plainMessage('Fabric type is required by the Amazon category mapping.')).toBe('Add the fabric type. Amazon needs it for this category.')
    expect(plainMessage('country_of_origin is required by the Flipkart category mapping.')).toBe('Add the country of origin. Flipkart needs it for this category.')
    expect(plainMessage('mrp is required by the Amazon category mapping.')).toBe('Add the MRP. Amazon needs it for this category.')
    expect(plainMessage('Fabric type is required by the Myntra category mapping.')).toBe('Fabric type is required by the Myntra category mapping.')
  })
})

describe('sellerFinding (prod QA 9 Nov, item 25)', () => {
  it('keeps MRP and HSN in capitals inside a sentence', () => {
    const missing = (field: string) => sellerFinding({ field, error_code: 'MISSING_ATTRIBUTE', message: 'x' }).action
    expect(missing('facts.mrp')).toBe('Add MRP on the product page, then check again.')
    expect(missing('attributes.hsn_code')).toBe('Add HSN code on the product page, then check again.')
  })

  it('never shows the agent guidance or raw keys', () => {
    const missing = sellerFinding({
      field: 'attributes.color',
      error_code: 'MISSING_ATTRIBUTE',
      message: 'the color attribute is required for this category',
      suggestion: 'Set attributes.color from the product data. If the source does not state it, leave it unset and flag the row rather than guessing.',
    })
    expect(missing).toEqual({ message: 'Colour is required for this category.', action: 'Add colour on the product page, then check again.' })
    const other = sellerFinding({
      field: 'attributes.fabric_type',
      error_code: 'VALUE_NOT_ALLOWED',
      message: 'the fabric_type attribute is not allowed',
      suggestion: 'Set attributes.fabric_type from the product data.',
    })
    expect(other.message).toBe('The Fabric type attribute is not allowed')
    expect(other.action).toBe('Fix fabric type on the product page, then check again.')
    expect(sellerFinding({ field: 'content.title', message: 'Title is too long.', suggestion: 'Keep it under 200 characters.' })).toEqual({
      message: 'Title is too long.',
      action: 'Keep it under 200 characters.',
    })
  })
})

describe('no API text for the seller (client pass 2, B13)', () => {
  const API = /\/api\/|\b(?:GET|POST|PUT|PATCH|DELETE)\s+\//
  it('a stored finding drops its API path and verb', () => {
    const old = "gender is required to list apparel on Amazon; set the product's gender (PATCH /api/v1/products/{product_id})."
    expect(withoutApiText(old)).toBe("gender is required to list apparel on Amazon; set the product's gender.")
    const t = findingText({ message: old, suggestion: 'Call POST /api/v1/listings/x/validate', source: 'amazon_adapter' })
    expect(t.message).not.toMatch(API)
    expect(t.message).toBe("Gender is required to list apparel on Amazon; set the product's gender.")
    expect(t.suggestion ?? '').not.toMatch(API)
    expect(plainMessage('set it (PATCH /api/v1/products/{product_id})')).toBe('set it')
    expect(sellerFinding({ field: 'facts.gender', message: old }).message).not.toMatch(API)
  })
  it('plain text is left as it is', () => {
    for (const s of ['Add the gender on the product page, then check again.', 'Sleeve 3/4 , cotton', 'POSTER size']) expect(withoutApiText(s)).toBe(s)
  })
  it('a product fact links to the product page', () => {
    expect(isProductField('facts.gender')).toBe(true)
    expect(isProductField('variants[SKU-1].facts.size')).toBe(true)
    expect(isProductField('attributes.fit')).toBe(false)
    expect(isProductField(null)).toBe(false)
  })
})
