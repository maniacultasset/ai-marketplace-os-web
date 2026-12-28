/**
 * "What changed" of one alert (V2 Week 2): each changed field with its value before and now and the
 * time Kuinn read each, on /monitoring and on the issue page of the same alert. `changes.ts` words it.
 * The values are another party's text: printed as text, an image only from an https address. Nothing
 * shows when the answer names no change (a backend without the field, or an alert about something else).
 */
import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { SavedPhoto } from '@/components/la/saved-photo'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { changeView, readTime, safeImage, type Entry, type MonitoringChange, type SideView } from './changes'
import type { MonitoringAlert } from './model'

/** Fields in view before the button. */
const FOLD = 3

function OutsideImage({ address, alt, small }: { address: string; alt: string; small: boolean }) {
  const [failed, setFailed] = useState(false)
  const src = safeImage(address)
  if (src && !failed)
    return <SavedPhoto src={src} alt={alt} fit="contain" iconSize={20} className={cn('rounded-control border border-line bg-photo', small ? 'size-20' : 'size-36')} onError={() => setFailed(true)} />
  return (
    <div className="min-w-0 text-small" data-testid="image-fallback">
      <p className="text-ink">{src ? 'This image did not load.' : 'This image cannot be shown here.'}</p>
      <p className="text-caption wrap-anywhere text-ink-2">{address}</p>
    </div>
  )
}

function EntryText({ entry }: { entry: Entry }) {
  return (
    <>
      {entry.mark ? <b className="font-semibold text-ink">{entry.mark}: </b> : null}
      <span className="whitespace-pre-wrap">{entry.text}</span>
    </>
  )
}

/** `image`: the size of the images, the same before and now; null when the value is text. */
function Side({ name, side, entries, label, image }: { name: string; side: SideView; entries: Entry[]; label: string; image: 'one' | 'many' | null }) {
  const many = entries.length > 1
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-2">
        <span className="font-semibold text-ink">{name}</span> · {side.readAt ? <time dateTime={side.readAt}>{readTime(side.readAt)}</time> : readTime(null)}
      </dt>
      <dd className="mt-1 min-w-0 text-body wrap-anywhere text-ink">
        {side.words ? (
          <p className="text-ink-2">{side.words}</p>
        ) : image ? (
          <ul className="flex flex-wrap gap-2">
            {entries.map((e, i) => (
              <li key={`${i}-${e.text}`} className="min-w-0">
                <OutsideImage address={e.text} small={image === 'many'} alt={`${label}${many ? ` ${i + 1} of ${entries.length}` : ''}, ${name.toLowerCase()}`} />
              </li>
            ))}
          </ul>
        ) : many ? (
          <ul className="flex list-disc flex-col gap-1 pl-4 marker:text-ink-3">
            {entries.map((e, i) => (
              <li key={i}>
                <EntryText entry={e} />
              </li>
            ))}
          </ul>
        ) : (
          <p>
            <EntryText entry={entries[0]!} />
          </p>
        )}
        {side.cut ? <p className="mt-1 text-caption text-ink-2">Too long to show in full. This is the first part.</p> : null}
      </dd>
    </div>
  )
}

function Change({ change, closed, level, headRef }: { change: MonitoringChange; closed: boolean; level: 4 | 5; headRef?: Ref<HTMLHeadingElement> }) {
  const [all, setAll] = useState(false)
  const id = useId()
  const v = changeView(change)
  const Head = `h${level}` as const
  const note = v.note ?? (all ? null : v.foldNote)
  const image = v.kind !== 'image' ? null : v.before.entries.length > 1 || v.after.entries.length > 1 ? 'many' : 'one'
  const side = (name: string, s: SideView) => <Side name={name} side={s} entries={all ? s.entries : s.short} label={change.label} image={image} />
  return (
    <li className="border-t border-line py-3" aria-labelledby={id} data-testid="alert-change">
      <Head id={id} ref={headRef} tabIndex={headRef ? -1 : undefined} className="focus-ring rounded-sm font-sans text-body font-semibold wrap-anywhere text-ink">
        {change.label}
      </Head>
      <dl className="mt-2 grid gap-3 @sm:grid-cols-2 @sm:gap-4">
        {side('Before', v.before)}
        {/* A closed alert keeps the value it told of: the listing can read otherwise by now. */}
        {side(closed ? 'After' : 'Now', v.after)}
      </dl>
      {note ? <p className="mt-2 text-small text-ink-2">{note}</p> : null}
      {v.foldable ? (
        <Button variant="ghost" size="sm" className="mt-1 -ml-3 max-sm:min-h-11!" aria-expanded={all} aria-label={`${all ? 'Show less' : 'Show more'}: ${change.label}`} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'Show more'}
        </Button>
      ) : null}
    </li>
  )
}

export function AlertChanges({ alert, level = 4, className }: { alert: Pick<MonitoringAlert, 'changes' | 'changes_cut' | 'lifecycle'>; level?: 3 | 4; className?: string }) {
  const [all, setAll] = useState(false)
  // The button goes away with its press: focus moves on to the first field it opened.
  const next = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (all) next.current?.focus()
  }, [all])
  const id = useId()
  const changes = alert.changes ?? []
  if (!changes.length) return null
  const shown = all ? changes : changes.slice(0, FOLD)
  const rest = changes.length - shown.length
  const closed = alert.lifecycle === 'resolved' || alert.lifecycle === 'dismissed'
  const Head = `h${level}` as const
  return (
    <section aria-labelledby={id} className={cn('@container', className)} data-testid="alert-changes">
      <Head id={id} className="pb-2 text-body font-bold text-ink">
        What changed
      </Head>
      <ul className="border-b border-line">
        {shown.map((c, i) => (
          <Change key={`${i}-${c.field}`} change={c} closed={closed} level={level === 3 ? 4 : 5} headRef={i === FOLD ? next : undefined} />
        ))}
      </ul>
      {alert.changes_cut ? (
        <p className="mt-2 text-small text-ink-2" data-testid="changes-cut">
          More than {changes.length} fields changed. Only the first {changes.length} are here.
        </p>
      ) : null}
      {rest ? (
        <Button variant="secondary" size="sm" className="mt-2 max-sm:min-h-11!" onClick={() => setAll(true)} data-testid="changes-more">
          Show {rest} more {rest === 1 ? 'field' : 'fields'}
        </Button>
      ) : null}
    </section>
  )
}
