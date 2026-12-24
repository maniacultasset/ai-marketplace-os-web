/** Settings sub-nav: an item hangs on its role and, for V2 items, on its switch. */
import { describe, expect, it } from 'vitest'
import type { Policy } from '@/lib/permissions'
import { ADVANCED_GROUP, inAdvanced, SETTINGS_ITEMS, visibleSettingsItems } from './settings-items'

const all = () => true
const labels = (items: { label: string }[]) => items.map((i) => i.label)

describe('visibleSettingsItems', () => {
  it('V2 Week 4: Fee tables is hidden while profit is off, and shown under Advanced while on', () => {
    expect(labels(visibleSettingsItems(all, { profit: false }))).not.toContain('Fee tables')
    const on = visibleSettingsItems(all, { profit: true })
    expect(on.find((i) => i.label === 'Fee tables')).toMatchObject({ to: '/settings/fees', group: ADVANCED_GROUP })
  })

  it('with every switch off the items are the V1 list', () => {
    expect(labels(visibleSettingsItems(all, { profit: false }))).toEqual(labels(SETTINGS_ITEMS.filter((i) => !i.switch)))
  })

  it('Fee tables needs no role: every role reads the fee tables', () => {
    const reader = (p: Policy) => p !== 'team:manage'
    expect(labels(visibleSettingsItems(reader, { profit: true }))).toContain('Fee tables')
    expect(labels(visibleSettingsItems(reader, { profit: true }))).not.toContain('Team and brands')
  })

  it('keeps every page and Soon row, the rare ones last under Advanced', () => {
    const groups = SETTINGS_ITEMS.map((i) => i.group)
    const first = groups.indexOf(ADVANCED_GROUP)
    expect(groups.slice(first).every((g) => g === ADVANCED_GROUP)).toBe(true)
    expect(SETTINGS_ITEMS.flatMap((i) => i.to ?? []).sort()).toEqual(
      ['/account', '/brand', '/rules', '/settings', '/settings/compliance', '/settings/fees', '/settings/imports', '/settings/security', '/team'].sort(),
    )
    expect(labels(SETTINGS_ITEMS.filter((i) => i.reason))).toEqual(['Notifications', 'Audit log'])
  })

  it('knows when a page sits under Advanced', () => {
    for (const p of ['/rules', '/rules/check', '/settings/fees', '/settings/imports']) expect(inAdvanced(p)).toBe(true)
    for (const p of ['/settings', '/settings/compliance', '/settings/security', '/brand', '/team', '/account', '/rulesx']) expect(inAdvanced(p)).toBe(false)
  })
})
