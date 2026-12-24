import { Link } from '@tanstack/react-router'
import { Fragment, type ReactNode } from 'react'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { cn } from '@/lib/utils'
import { STICKY_ASIDE_WIDE_PAGE } from './split-layout'

export interface Crumb {
  label: string
  /** Omit for the current page. */
  to?: string
}

/** Page title block: optional breadcrumbs, title, description and right-aligned actions. */
export function PageHeader({
  title,
  description,
  breadcrumbs,
  actions,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  breadcrumbs?: Crumb[]
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('flex flex-col gap-3 pb-5', className)}>
      {breadcrumbs?.length ? (
        <Breadcrumb>
          <BreadcrumbList>
            {breadcrumbs.map((c, i) => (
              <Fragment key={`${c.label}-${i}`}>
                {i > 0 ? <BreadcrumbSeparator /> : null}
                <BreadcrumbItem>
                  {c.to ? (
                    <BreadcrumbLink asChild>
                      <Link to={c.to}>{c.label}</Link>
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage>{c.label}</BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      ) : null}
      {/* From sm the title keeps 16rem: actions that do not fit beside it go under it. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-x-4">
        <div className="min-w-0 sm:flex-1 sm:basis-64">
          <h1
            className="line-clamp-2 font-display text-h1 break-words text-balance text-ink"
            title={typeof title === 'string' ? title : undefined}
          >
            {title}
          </h1>
          {description ? <p className="mt-1 max-w-[70ch] text-body [overflow-wrap:anywhere] text-ink-2">{description}</p> : null}
        </div>
        {/* -2px: a 36px button centres on the 32px first line of the title. */}
        {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full sm:-mt-0.5">{actions}</div> : null}
      </div>
    </header>
  )
}

/**
 * Standard page container used by every route under the app shell: --page-max (shared with the
 * top bar, so the title and the page edges line up) so data pages use
 * the panel, with tight-but-airy padding. Forms keep a readable measure by sitting in the main
 * column of <PageColumns> (never a lone max-w-3xl column stranded in a wide panel).
 */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('animate-page-in mx-auto w-full max-w-[var(--page-max)] px-4 pt-5 pb-10 md:p-7 md:pb-12', className)}>
      {children}
    </div>
  )
}

/**
 * Two-column page body once the page itself is 56rem wide (not the window: the sidebar and the
 * settings menu take their share first): the main column (forms, detail content) and a side column
 * (summary, help, related records from real data). The aside stays at the top of the page's scroll
 * container while the main column scrolls (it scrolls inside itself when taller than the screen).
 * Below that the aside stacks under the main column (or above it with `asideFirst`).
 *
 *   <PageColumns aside={<SummaryCard … />}>
 *     <FormCard … />
 *   </PageColumns>
 */
export function PageColumns({
  children,
  aside,
  asideWidth = 'md',
  asideFirst,
  className,
}: {
  children: ReactNode
  aside: ReactNode
  /** sm = 18rem, md = 20rem, lg = 24rem. */
  asideWidth?: 'sm' | 'md' | 'lg'
  /** On mobile, render the aside above the main column. */
  asideFirst?: boolean
  className?: string
}) {
  const cols = {
    sm: '@min-[56rem]:grid-cols-[minmax(0,1fr)_18rem]',
    md: '@min-[56rem]:grid-cols-[minmax(0,1fr)_20rem]',
    lg: '@min-[56rem]:grid-cols-[minmax(0,1fr)_24rem]',
  }[asideWidth]
  return (
    <div className="@container">
      <div className={cn('grid items-start gap-5 lg:gap-6', cols, className)}>
        <div className={cn('flex min-w-0 flex-col gap-5', asideFirst && 'order-2 @min-[56rem]:order-1')}>{children}</div>
        <aside className={cn('flex min-w-0 flex-col gap-4', STICKY_ASIDE_WIDE_PAGE, asideFirst && 'order-1 @min-[56rem]:order-2')}>
          {aside}
        </aside>
      </div>
    </div>
  )
}

/**
 * Bottom action bar for long forms: sticks to the bottom of its scroll container (the window on a
 * phone, <main> or the split pane on desktop) while the form scrolls, so the
 * primary action is always reachable. Put it as the last child of the form.
 */
export function StickyActions({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      data-slot="footer-bar"
      className={cn(
        'sticky bottom-0 z-10 -mx-4 mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-raised-up md:-mx-7 md:px-7 lg:mx-0 lg:rounded-card lg:border lg:px-4 lg:pb-3 lg:shadow-raised-lg',
        className,
      )}
    >
      {children}
    </div>
  )
}
