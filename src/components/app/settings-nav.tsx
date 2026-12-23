/**
 * The settings sub-nav rows. The last group, Advanced, holds the rare pages: from 1024px it is closed
 * until the person opens it or is on one of its pages. In the sideways scroller below that its rows
 * simply come last, so nothing there needs a second press.
 */
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { Icon, IconGlyph } from '@/components/la/icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { ADVANCED_GROUP, inAdvanced, type SubItem } from './settings-items'

/** Shared by links, the disabled "Soon" rows and the Advanced button, so all sit on the same box and line up. */
const ROW =
  'flex shrink-0 items-center gap-2.5 rounded-tile border border-transparent px-3 py-2 max-lg:min-h-11 max-lg:whitespace-nowrap [&_svg]:shrink-0'

const LINK = `tactile ${ROW} text-ink-2 hover:bg-hover hover:text-ink active:shadow-pressed [&_svg]:text-ink-3 [&[data-status=active]_svg]:text-brand data-[status=active]:border-line data-[status=active]:bg-surface data-[status=active]:font-bold data-[status=active]:text-brand data-[status=active]:shadow-raised-sm`

function Row({ item: i }: { item: SubItem }) {
  if (i.to)
    return (
      <Link to={i.to} activeOptions={{ exact: i.to === '/settings', includeSearch: false }} className={LINK}>
        <IconGlyph icon={i.icon} size={16} />
        {i.label}
      </Link>
    )
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} aria-disabled className={`focus-ring ${ROW} cursor-not-allowed text-ink-3`}>
          <IconGlyph icon={i.icon} size={16} className="text-ink-3" />
          {i.label}
          <span className="text-caption font-semibold">Soon</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{i.reason}</TooltipContent>
    </Tooltip>
  )
}

export function SettingsNavItems({ items, pathname }: { items: readonly SubItem[]; pathname: string }) {
  const id = useId()
  const inside = inAdvanced(pathname)
  // Landing on one of its pages opens the group; the person's own choice holds after that.
  const [seen, setSeen] = useState(inside)
  const [open, setOpen] = useState(inside)
  if (inside !== seen) {
    setSeen(inside)
    if (inside) setOpen(true)
  }
  const main = items.filter((i) => i.group !== ADVANCED_GROUP)
  const advanced = items.filter((i) => i.group === ADVANCED_GROUP)
  return (
    <>
      {main.map((i, n) => (
        <div key={i.label} className="contents">
          {/* Headings are for the 200px column only; the sideways scroller below 1024px stays one row. */}
          {i.group && i.group !== main[n - 1]?.group ? (
            <p className={cn('hidden px-3 pb-1 text-caption text-ink-3 lg:block', n === 0 ? 'pt-0' : 'pt-4')}>{i.group}</p>
          ) : null}
          <Row item={i} />
        </div>
      ))}
      {advanced.length ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((o) => !o)}
            data-testid="settings-advanced"
            className="focus-ring tactile mt-4 hidden w-full shrink-0 items-center justify-between gap-2 rounded-tile px-3 py-2 text-left text-ink-2 hover:bg-hover hover:text-ink lg:flex"
          >
            {ADVANCED_GROUP}
            <Icon name="chev" size={16} className={cn('shrink-0 text-ink-3 motion-safe:transition-transform motion-safe:duration-150', open && 'rotate-180')} />
          </button>
          <div id={id} data-testid="settings-advanced-items" className={cn('contents', !open && 'lg:hidden')}>
            {advanced.map((i) => (
              <Row key={i.label} item={i} />
            ))}
          </div>
        </>
      ) : null}
    </>
  )
}
