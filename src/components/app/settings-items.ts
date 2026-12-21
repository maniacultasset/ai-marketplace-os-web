/**
 * The settings sub-nav items (hi-fi 19), apart from the route file so the filter can be tested.
 * An item may hang on a role (`action`) and on a V2 switch (`switch`): a switched-off item is not
 * shown at all, so a brand without it sees exactly V1.
 */
import { IndianRupee } from 'lucide-react'
import { CONCEPT_ICON } from '@/components/la/concept-icons'
import type { IconSource } from '@/components/la/icons'
import { NOT_YET } from '@/components/la/unavailable'
import type { Policy } from '@/lib/permissions'

export type SubPath =
  | '/brand'
  | '/settings/compliance'
  | '/settings'
  | '/team'
  | '/rules'
  | '/settings/imports'
  | '/account'
  | '/settings/security'
  | '/settings/fees'

export interface SubItem {
  label: string
  icon: IconSource
  to?: SubPath
  action?: Policy
  /** Not available yet: shown disabled with this reason. */
  reason?: string
  /**
   * The group heading this item sits under (sentence case, as the sidebar's section labels). The
   * heading renders before the first visible item of each group, so a group keeps its heading
   * when a role hides one of its items.
   */
  group?: string
  /** Shown only while this V2 switch is on for the brand (GET /tenants/me capabilities). */
  switch?: SettingsSwitch
}

/** The V2 switches a settings item can hang on. */
export type SettingsSwitch = 'profit'

/**
 * Hi-fi items, grouped: what the brand sells by, how the agent works, the workspace, and you.
 * Within each group the hi-fi order is kept. Every item and its route stay; Soon items stay.
 */
export const SETTINGS_ITEMS: readonly SubItem[] = [
  { label: 'Brand profile', icon: CONCEPT_ICON.brandProfile, to: '/brand', group: 'Brand' },
  { label: 'Compliance', icon: 'shield', to: '/settings/compliance', group: 'Brand' },
  { label: 'Marketplace rules', icon: CONCEPT_ICON.rules, to: '/rules', group: 'Brand' },
  { label: 'Fee tables', icon: IndianRupee, to: '/settings/fees', group: 'Brand', switch: 'profit' },
  { label: 'Autonomy', icon: 'sliders', to: '/settings', group: 'Agent' },
  { label: 'Notifications', icon: 'bell', reason: NOT_YET.notifications, group: 'Agent' },
  { label: 'Team and brands', icon: 'users', to: '/team', action: 'team:manage', group: 'Workspace' },
  { label: 'Imports history', icon: 'table', to: '/settings/imports', group: 'Workspace' },
  { label: 'Audit log', icon: CONCEPT_ICON.auditLog, reason: NOT_YET.auditLog, group: 'Workspace' },
  { label: 'Account', icon: 'user', to: '/account', group: 'You' },
  { label: 'Security', icon: 'lock', to: '/settings/security', group: 'You' },
]

/** The items this person sees: their role allows it, and its switch (if any) is on. */
export function visibleSettingsItems(can: (p: Policy) => boolean, on: Record<SettingsSwitch, boolean>): SubItem[] {
  return SETTINGS_ITEMS.filter((i) => (!i.action || can(i.action)) && (!i.switch || on[i.switch]))
}

