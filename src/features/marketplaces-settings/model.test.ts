import { describe, expect, it } from 'vitest'
import { CONTRACT_MARKETPLACES, hasAdapter, MARKETPLACES, marketplaceInfo, STAGED_MARKETPLACES } from '@/components/la/marketplace'
import { comingSoon, draftOpen, openForDrafts } from '@/features/marketplaces/meta'
import { NOT_YET } from '@/components/la/unavailable'
import type { CurrentAccounts, MarketplaceAccount } from '@/features/marketplaces/api'
import {
  AUTO_FIX_SCOPE,
  AUTO_FIX_TRIES,
  auditActorLabel,
  mergeActivity,
  submissionEvents,
  connectionFor,
  connectedNext,
  regionText,
  defaultSelection,
  isSupported,
  isTokenExpired,
  SUPPORTED,
  WAITLIST,
} from './model'

const account = (over: Partial<MarketplaceAccount> = {}): MarketplaceAccount => ({
  id: '0b1c2d3e-0000-4000-8000-000000000301',
  marketplace: 'amazon',
  seller_id: 'A1FAKESELLER',
  publishing_enabled: true,
  region: 'eu-west-1',
  status: 'active',
  needs_reconnect_since: null,
  expires_at: '2026-10-16T12:00:00Z',
  created_at: '2026-10-01T09:00:00Z',
  ...over,
})

const current = (over: Partial<CurrentAccounts['live']> = {}, prev: Partial<CurrentAccounts['previous']> = {}): CurrentAccounts => ({
  live: { amazon: null, flipkart: null, myntra: null, meesho: null, nykaa: null, ...over },
  previous: { amazon: null, flipkart: null, myntra: null, meesho: null, nykaa: null, ...prev },
})

describe('connectionFor', () => {
  it('is not-connected with no live account, keeping the revoked one as context', () => {
    const prev = account({ status: 'revoked' })
    const c = connectionFor(current({}, { amazon: prev }), 'amazon')
    expect(c).toEqual({ marketplace: 'amazon', kind: 'not-connected', account: null, previous: prev })
  })
  it('maps active to connected and needs_reconnect to reconnect', () => {
    expect(connectionFor(current({ amazon: account() }), 'amazon').kind).toBe('connected')
    const f = account({ marketplace: 'flipkart', status: 'needs_reconnect', needs_reconnect_since: '2026-10-15T00:00:00Z' })
    expect(connectionFor(current({ flipkart: f }), 'flipkart').kind).toBe('reconnect')
  })
})

describe('defaultSelection', () => {
  it('falls back to Amazon while loading or when nothing is connected', () => {
    expect(defaultSelection(undefined)).toBe('amazon')
    expect(defaultSelection(current())).toBe('amazon')
  })
  it('prefers the row that needs reconnecting, then a connected one', () => {
    const f = account({ marketplace: 'flipkart', status: 'needs_reconnect' })
    expect(defaultSelection(current({ amazon: account(), flipkart: f }))).toBe('flipkart')
    expect(defaultSelection(current({ flipkart: account({ marketplace: 'flipkart' }) }))).toBe('flipkart')
  })
})

describe('isTokenExpired', () => {
  const now = new Date('2026-10-16T12:00:00Z').getTime()
  it('is true only for an active account past its expiry', () => {
    expect(isTokenExpired(account({ expires_at: '2026-10-16T11:59:00Z' }), now)).toBe(true)
    expect(isTokenExpired(account({ expires_at: '2026-10-16T12:00:00Z' }), now)).toBe(true)
    expect(isTokenExpired(account({ expires_at: '2026-10-16T13:00:00Z' }), now)).toBe(false)
    expect(isTokenExpired(account({ expires_at: null }), now)).toBe(false)
    expect(isTokenExpired(account({ status: 'needs_reconnect', expires_at: '2026-10-01T00:00:00Z' }), now)).toBe(false)
    expect(isTokenExpired(null, now)).toBe(false)
  })
})

describe('marketplace lists', () => {
  it('supported = has an adapter, and the waitlist covers every other designed marketplace', () => {
    expect(SUPPORTED).toEqual(['amazon', 'flipkart'])
    expect(isSupported('amazon')).toBe(true)
    expect(isSupported('myntra')).toBe(false)
    const designed = MARKETPLACES.map((m) => m.id)
    expect([...SUPPORTED, ...WAITLIST.map((w) => w.id)].sort()).toEqual([...designed].sort())
  })
  it('every waitlist row carries the honest reason, never an action', () => {
    for (const w of WAITLIST) expect([w.note, w.reason]).toEqual(['On the roadmap', NOT_YET.waitlist])
  })
})

describe('MKT-11: "supported" means "has an adapter"', () => {
  it('the contract enum is not support: staged myntra, meesho and nykaa have no adapter', () => {
    expect(STAGED_MARKETPLACES).toEqual(['myntra', 'meesho', 'nykaa'])
    for (const m of CONTRACT_MARKETPLACES) {
      expect(hasAdapter(m)).toBe(m === 'amazon' || m === 'flipkart')
      expect(isSupported(m)).toBe(hasAdapter(m))
      expect(marketplaceInfo(m).supported).toBe(hasAdapter(m))
      expect((STAGED_MARKETPLACES as readonly string[]).includes(m)).toBe(!hasAdapter(m))
    }
    expect(hasAdapter('ajio')).toBe(false)
    expect(hasAdapter(undefined)).toBe(false)
  })
  it('the roadmap rows are every marketplace with no adapter, in the design order', () => {
    expect(WAITLIST.map((w) => w.id)).toEqual(['myntra', 'ajio', 'meesho', 'nykaa'])
    for (const m of STAGED_MARKETPLACES) expect(WAITLIST.map((w) => w.id)).toContain(m)
  })
  it('a roadmap row never words Connect', () => {
    for (const w of WAITLIST) expect(`${w.note} ${w.reason}`).not.toMatch(/connect/i)
  })
  it('a staged marketplace never opens drafts or reads Coming soon, even with an account for it', () => {
    for (const m of STAGED_MARKETPLACES) {
      expect(draftOpen(m, [m])).toBe(false)
      expect(draftOpen(m, [])).toBe(false)
      expect(comingSoon(m, [])).toBe(false)
    }
    expect(openForDrafts(['amazon', 'myntra', 'nykaa'], ['amazon', 'myntra', 'nykaa'])).toEqual(['amazon'])
  })
  it('keeps the adapter marketplaces as they were', () => {
    expect(draftOpen('amazon', [])).toBe(true)
    expect(draftOpen('flipkart', [])).toBe(false)
    expect(draftOpen('flipkart', ['flipkart'])).toBe(true)
    expect(comingSoon('flipkart', [])).toBe(true)
    expect(comingSoon('flipkart', ['flipkart'])).toBe(false)
    expect(comingSoon('amazon', [])).toBe(false)
  })
})

describe('autonomy', () => {
  it('keeps the five designed auto-fix rows in order, each with its live mode (prod QA 9 Nov)', () => {
    expect(AUTO_FIX_SCOPE).toHaveLength(5)
    expect(AUTO_FIX_SCOPE.map((r) => r.label)).toEqual([
      'Match colours and sizes to the marketplace’s own list',
      'Fix the format of units and barcodes',
      'Work out values that follow from others',
      'Group sizes and colours under one product again',
      'Rewrite titles that break a marketplace rule',
    ])
    // data fixes run on their own; content waits for a person; the rest is planned
    expect(AUTO_FIX_SCOPE.map((r) => r.mode)).toEqual(['auto', 'auto', 'planned', 'planned', 'approval'])
    expect(AUTO_FIX_TRIES).toBe(3)
  })
})

describe('auditActorLabel', () => {
  it('names the signed-in user, the agent and support; others are "Your team"', () => {
    expect(auditActorLabel({ actor_type: 'user', actor_user_id: 'u1' }, 'u1')).toBe('You')
    expect(auditActorLabel({ actor_type: 'user', actor_user_id: 'u2' }, 'u1')).toBe('Your team')
    expect(auditActorLabel({ actor_type: 'user', actor_user_id: null }, undefined)).toBe('Your team')
    expect(auditActorLabel({ actor_type: 'system' }, 'u1')).toBe('Kuinn')
    expect(auditActorLabel({ actor_type: 'staff' }, 'u1')).toBe('Support team')
  })

  it('names a teammate by the name the API sends (item 17)', () => {
    expect(auditActorLabel({ actor_type: 'user', actor_user_id: 'u2', actor_name: 'Priya Sharma' }, 'u1')).toBe('Priya Sharma')
    expect(auditActorLabel({ actor_type: 'user', actor_user_id: 'u1', actor_name: 'Asha Mehta' }, 'u1')).toBe('You')
    expect(auditActorLabel({ actor_type: 'user', actor_user_id: 'u2', actor_name: '  ' }, 'u1')).toBe('Your team')
    expect(auditActorLabel({ actor_type: 'system', actor_name: 'x' }, 'u1')).toBe('Kuinn')
  })
})

describe('Activity: what the marketplace said', () => {
  const sub = (over: Partial<Parameters<typeof submissionEvents>[0][number]>) => ({
    id: 's1',
    attempt: 1,
    operation: 'create' as const,
    outcome: 'rejected' as const,
    created_at: '2026-11-08T10:00:00Z',
    sent_at: '2026-11-08T10:00:05Z',
    responded_at: '2026-11-08T10:01:00Z',
    error: { errors: [{ message: 'The value provided for color is not allowed.' }] },
    ...over,
  })
  it('shows each send and its outcome, a resend as a resend', () => {
    const rows = submissionEvents([sub({}), sub({ id: 's2', attempt: 2, operation: 'patch', outcome: 'live', sent_at: '2026-11-08T11:00:00Z', responded_at: null, resolved_at: '2026-11-08T11:05:00Z', error: null })], 'Amazon')
    expect(rows.map((r) => r.label)).toEqual(['Sent to Amazon', 'Rejected by Amazon', 'Sent the fixes to Amazon again', 'Live on Amazon'])
    expect(rows[1]!.reason).toBe('The value provided for color is not allowed.')
    const merged = mergeActivity([{ id: 'a', at: '2026-11-08T10:30:00Z', label: 'Approved', by: 'You', reason: null }], rows)
    expect(merged.map((r) => r.label)).toEqual(['Live on Amazon', 'Sent the fixes to Amazon again', 'Approved', 'Rejected by Amazon', 'Sent to Amazon'])
  })
  it('a send with no answer yet is only the send', () => {
    expect(submissionEvents([sub({ outcome: 'pending', responded_at: null })], 'Amazon').map((r) => r.label)).toEqual(['Sent to Amazon'])
  })
})

describe('regionText (Chrome pass 2: Region read "—")', () => {
  it('names the API region only: the marketplace id is a code for support', () => {
    expect(regionText({ marketplace: 'amazon', region: 'India' })).toBe('India')
  })
  it('falls back to the one region Kuinn connects when the API has none', () => {
    expect(regionText({ marketplace: 'amazon', region: null })).toBe('India')
    expect(regionText({ marketplace: 'flipkart', region: '  ' })).toBe('India')
  })
})

describe('connectedNext (Chrome pass 2: no paused note, no next step)', () => {
  it('says publishing is paused while the kill switch is off, and the next step', () => {
    const next = connectedNext({ status: 'active', publishing_enabled: false }, 'Amazon')
    expect(next?.paused).toMatch(/^Sending to Amazon is paused by Kuinn for now\./)
    expect(next?.paused).toContain('nothing is sent')
    expect(next?.text).toContain('“Write for Amazon”')
    expect(next?.text).toContain('Nothing goes to Amazon until you approve')
  })
  it('has no paused note when publishing is on', () => {
    expect(connectedNext({ status: 'active', publishing_enabled: true }, 'Amazon')?.paused).toBeNull()
  })
  it('gives a reconnect account no next step (its banner says what to do)', () => {
    expect(connectedNext({ status: 'needs_reconnect', publishing_enabled: false }, 'Amazon')).toBeNull()
  })
})
