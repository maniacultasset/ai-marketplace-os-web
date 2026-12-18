import { describe, expect, it } from 'vitest'
import { BUILT, CAPABILITIES } from '@/api/capabilities'
import { activeNavId, isNavActive, NAV_ITEMS, NAV_SECTIONS, tenantFlagOn } from './nav'
import { ACTIONS, PLATFORM_ADMIN } from './permissions'

describe('nav registry', () => {
  it('has unique ids and paths', () => {
    expect(new Set(NAV_ITEMS.map((i) => i.id)).size).toBe(NAV_ITEMS.length)
    expect(new Set(NAV_ITEMS.map((i) => i.to)).size).toBe(NAV_ITEMS.length)
  })
  it('puts every main item in a known section, in section order', () => {
    const main = NAV_ITEMS.filter((i) => i.placement === 'main')
    for (const i of main) expect(NAV_SECTIONS).toContain(i.section)
    const order = main.map((i) => NAV_SECTIONS.indexOf(i.section!))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })
  it('gates every item on a real policy and capability', () => {
    for (const i of NAV_ITEMS) {
      expect(i.action === PLATFORM_ADMIN || (ACTIONS as readonly string[]).includes(i.action)).toBe(true)
      if (i.capability) expect(CAPABILITIES).toContain(i.capability)
    }
  })
  it('shows the sign-up queue and brands to platform admins only', () => {
    expect(NAV_ITEMS.filter((i) => i.action === PLATFORM_ADMIN).map((i) => i.id)).toEqual(['signups', 'brands'])
  })
  it('follows the hi-fi sidebar order', () => {
    expect(NAV_ITEMS.filter((i) => i.section === 'Main').map((i) => i.label)).toEqual([
      'Home',
      'Products',
      'Add products',
      'Inbox',
      'Monitoring',
      'Marketplace listings',
      'Marketplaces',
      'Activity',
      'Settings',
    ])
    expect(NAV_ITEMS.find((i) => i.id === 'inbox')?.capability).toBe('inbox')
    // Monitoring waits for the brand's switch, never the probe (which keeps items while it loads).
    const monitoring = NAV_ITEMS.find((i) => i.id === 'monitoring')
    expect(monitoring?.tenantFlag).toBe('monitoring_enabled')
    expect(monitoring?.capability).toBeUndefined()
    expect(NAV_ITEMS.find((i) => i.id === 'signups')?.capability).toBe('signups')
    expect(Object.keys(BUILT).sort()).toEqual([...CAPABILITIES].sort())
  })
  it('shows Monitoring only once the brand read says monitoring is on', () => {
    const monitoring = NAV_ITEMS.find((i) => i.id === 'monitoring')!
    expect(tenantFlagOn(monitoring, undefined)).toBe(false)
    expect(tenantFlagOn(monitoring, {})).toBe(false)
    expect(tenantFlagOn(monitoring, { monitoring_enabled: false })).toBe(false)
    expect(tenantFlagOn(monitoring, { monitoring_enabled: true })).toBe(true)
    const listings = NAV_ITEMS.find((i) => i.id === 'marketplace-listings')!
    expect(listings.tenantFlag).toBe('catalog_import_enabled')
    expect(tenantFlagOn(listings, { monitoring_enabled: true })).toBe(false)
    expect(tenantFlagOn(listings, { catalog_import_enabled: false })).toBe(false)
    expect(tenantFlagOn(listings, { catalog_import_enabled: true })).toBe(true)
    // The spend switch is a TenantFlag (Home's entry link waits for it) but no sidebar item uses it (Q32).
    expect(NAV_ITEMS.some((i) => i.tenantFlag === 'ai_spend_view_enabled')).toBe(false)
    expect(tenantFlagOn({ tenantFlag: 'ai_spend_view_enabled' }, { ai_spend_view_enabled: false })).toBe(false)
    expect(tenantFlagOn({ tenantFlag: 'ai_spend_view_enabled' }, { ai_spend_view_enabled: true })).toBe(true)
    // Items without a switch are never held back by it.
    expect(tenantFlagOn(NAV_ITEMS.find((i) => i.id === 'home')!, undefined)).toBe(true)
  })
  it('keeps a section highlighted on its sub-pages', () => {
    const settings = NAV_ITEMS.find((i) => i.id === 'settings')!
    expect(isNavActive(settings, '/team')).toBe(true)
    expect(isNavActive(settings, '/settings/autonomy')).toBe(true)
    expect(isNavActive(settings, '/settingsx')).toBe(false)
    const products = NAV_ITEMS.find((i) => i.id === 'products')!
    expect(isNavActive(products, '/listings/abc/review')).toBe(true)
    // V2 Week 3: AI spend is reached from Home, so Home stays highlighted on it.
    expect(activeNavId(NAV_ITEMS, '/ai-spend')).toBe('home')
  })
  it('highlights the most specific item', () => {
    expect(activeNavId(NAV_ITEMS, '/add/guided')).toBe('add')
    expect(activeNavId(NAV_ITEMS, '/products/123')).toBe('products')
    expect(activeNavId(NAV_ITEMS, '/imports/new')).toBe('add')
    expect(activeNavId(NAV_ITEMS, '/imports/123')).toBe('products')
    expect(activeNavId(NAV_ITEMS, '/nowhere')).toBeNull()
  })
})
