/** Settings sub-nav: an item hangs on its role and, for V2 items, on its switch. */
import { describe, expect, it } from 'vitest'
import type { Policy } from '@/lib/permissions'
import { SETTINGS_ITEMS, visibleSettingsItems } from './settings-items'

const all = () => true
const labels = (items: { label: string }[]) => items.map((i) => i.label)

describe('visibleSettingsItems', () => {
  it('V2 Week 4: Fee tables is hidden while profit is off, and shown in the Brand group while on', () => {
    expect(labels(visibleSettingsItems(all, { profit: false }))).not.toContain('Fee tables')
    const on = visibleSettingsItems(all, { profit: true })
    expect(on.find((i) => i.label === 'Fee tables')).toMatchObject({ to: '/settings/fees', group: 'Brand' })
  })

  it('with every switch off the items are the V1 list', () => {
    expect(labels(visibleSettingsItems(all, { profit: false }))).toEqual(labels(SETTINGS_ITEMS.filter((i) => !i.switch)))
  })

  it('Fee tables needs no role: every role reads the fee tables', () => {
    const reader = (p: Policy) => p !== 'team:manage'
    expect(labels(visibleSettingsItems(reader, { profit: true }))).toContain('Fee tables')
    expect(labels(visibleSettingsItems(reader, { profit: true }))).not.toContain('Team and brands')
  })
})
