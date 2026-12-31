/**
 * One field with its value on two sides: before and now in an alert, sent and on the marketplace on the
 * listing's page. The values are another party's text: printed as text, an image only from an https
 * address.
 */
import { useId, useState, type ReactNode, type Ref } from 'react'
import { SavedPhoto } from '@/components/la/saved-photo'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { safeImage, type ChangeView, type Entry, type PairWords, type SideView } from './changes'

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

/** `image`: the size of the images, the same on both sides; null when the value is text. */
function Side({ name, time, sentOn, side, entries, label, image, wide }: { name: string; time: string | null; sentOn?: string | null; side: SideView; entries: Entry[]; label: string; image: 'one' | 'many' | null; wide: boolean }) {
  const many = entries.length > 1
  return (
    <div className="min-w-0">
      <dt className={cn('text-caption text-ink-2', wide && '@2xl:sr-only')}>
        <span className="font-semibold text-ink">{name}</span>
        {time ? <> · {side.at ? <time dateTime={side.at}>{time}</time> : time}</> : null}
      </dt>
      <dd className={cn('mt-1 min-w-0 text-body wrap-anywhere text-ink', wide && '@2xl:mt-0')}>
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
        {sentOn ? <p className="mt-1 text-small text-ink-2">Sent {sentOn}</p> : null}
      </dd>
    </div>
  )
}

/** The columns of a wide row. */
const WIDE = '@2xl:grid @2xl:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1fr)] @2xl:gap-x-5'

/** The names of the columns above wide rows. Each value has its name for a screen reader, so this line is hidden to it. */
export function WideHead({ words }: { words: PairWords }) {
  return (
    <div aria-hidden className={cn('hidden pb-2 text-caption font-semibold text-ink-2', WIDE)}>
      <span>Field</span>
      <span>{words.names.first}</span>
      <span>{words.names.second}</span>
    </div>
  )
}

/**
 * `times`: each side says when it was read or sent; without it the page says that once. `wide`: from
 * 672px of room the field and its two sides are one line of a table, else the sides are under it.
 */
export function ValueRow({ label, view, words, level, chip, times = false, wide = false, headRef, testId, advice, sentOn }: {
  label: string
  view: ChangeView
  words: PairWords
  level: 4 | 5
  chip?: ReactNode
  times?: boolean
  wide?: boolean
  headRef?: Ref<HTMLHeadingElement>
  testId: string
  /** What to do about this row, in full. */
  advice?: string | null
  /** The day the first value went out, when the page's own line names another one. */
  sentOn?: string | null
}) {
  const [all, setAll] = useState(false)
  const id = useId()
  const Head = `h${level}` as const
  const note = view.note ?? (all ? null : view.foldNote)
  const image = view.kind !== 'image' ? null : view.before.entries.length > 1 || view.after.entries.length > 1 ? 'many' : 'one'
  const side = (place: 'first' | 'second', s: SideView) => (
    <Side name={words.names[place]} time={times ? words.time[place](s.at) : null} sentOn={place === 'first' ? sentOn : null} side={s} entries={all ? s.entries : s.short} label={label} image={image} wide={wide} />
  )
  return (
    <li className={cn('border-t border-line py-3', wide && WIDE)} aria-labelledby={id} data-testid={testId}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 self-start">
        <Head id={id} ref={headRef} tabIndex={headRef ? -1 : undefined} className="focus-ring min-w-0 rounded-sm font-sans text-body font-semibold wrap-anywhere text-ink">
          {label}
        </Head>
        {chip}
      </div>
      <dl className={cn('mt-2 grid gap-3 @sm:grid-cols-2 @sm:gap-4', wide && '@2xl:col-span-2 @2xl:mt-0 @2xl:gap-5')}>
        {side('first', view.before)}
        {side('second', view.after)}
      </dl>
      {note ? <p className={cn('mt-2 text-small text-ink-2', wide && '@2xl:col-span-2 @2xl:col-start-2')}>{note}</p> : null}
      {advice ? <p className={cn('mt-2 text-[15px] leading-[22px] wrap-anywhere text-ink', wide && '@2xl:col-span-2 @2xl:col-start-2')}>{advice}</p> : null}
      {view.foldable ? (
        <Button variant="ghost" size="sm" className={cn('mt-1 -ml-3 max-sm:min-h-11!', wide && '@2xl:col-start-2 @2xl:justify-self-start')} aria-expanded={all} aria-label={`${all ? 'Show less' : 'Show more'}: ${label}`} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'Show more'}
        </Button>
      ) : null}
    </li>
  )
}
