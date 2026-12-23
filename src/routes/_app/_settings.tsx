import { createFileRoute, Outlet, useRouterState } from '@tanstack/react-router'
import { useLayoutEffect, useRef } from 'react'
import { useProfitEnabled } from '@/features/profit/api'
import { visibleSettingsItems } from '@/components/app/settings-items'
import { SettingsNavItems } from '@/components/app/settings-nav'
import { useCan } from '@/lib/permissions'
import { ScrollPane, SplitLayout } from '@/components/app/split-layout'

/**
 * Settings area (hi-fi 19): a 200px sub-nav beside the page from 1024px, a horizontal scroller
 * above it below that. Pathless, so the existing /brand, /team, /rules and /account URLs keep
 * working inside it. Sign-up requests is a platform page in the main nav, not a setting.
 */
export const Route = createFileRoute('/_app/_settings')({
  staticData: { title: 'Settings' },
  component: SettingsLayout,
})

function SettingsLayout() {
  const can = useCan()
  const profit = useProfitEnabled()
  const items = visibleSettingsItems(can, { profit })
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navRef = useRef<HTMLElement>(null)
  // Below 1024px the nav scrolls sideways: keep the active item in view after each navigation.
  useLayoutEffect(() => {
    const active = navRef.current?.querySelector<HTMLElement>('[data-status="active"]')
    active?.scrollIntoView?.({ inline: 'center', block: 'nearest' })
  }, [pathname])
  return (
    // From 1024px the sub-nav and the page scroll on their own: a long page never carries the nav
    // away, and the page starts at its top on each settings link.
    <SplitLayout className="min-h-[calc(100svh-56px)] grid-rows-[auto_1fr] lg:min-h-0 lg:grid-cols-[200px_minmax(0,1fr)] lg:grid-rows-1">
      <ScrollPane
        as="nav"
        ref={navRef}
        scrollId="settings-nav"
        aria-label="Settings"
        data-testid="settings-nav"
        className="flex scroll-pr-8 scroll-pl-3 items-start gap-0.5 self-start overflow-x-auto border-b border-line bg-canvas px-3 py-2 lg:flex-col lg:items-stretch lg:self-stretch lg:overflow-x-hidden lg:border-r lg:border-b-0 lg:py-6"
      >
        <SettingsNavItems items={items} pathname={pathname} />
        {/* Right-edge cue that more items scroll in (horizontal layout only). */}
        <span aria-hidden className="pointer-events-none sticky right-0 w-6 shrink-0 self-stretch bg-linear-to-l from-canvas lg:hidden" />
      </ScrollPane>
      <ScrollPane scrollId="settings-page" resetOnNavigate data-testid="settings-page">
        <Outlet />
      </ScrollPane>
    </SplitLayout>
  )
}
