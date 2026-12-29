/**
 * "What changed" of one alert (V2 Week 2): each changed field with its value before and now and the
 * time Kuinn read each, on /monitoring and on the issue page of the same alert. `changes.ts` words it.
 * An alert about what was sent (`aboutSent`) has the sent value in place of the one before, so it is told
 * as sent and on the marketplace. Nothing shows when the answer names no change (a backend without the
 * field, or an alert about something else).
 */
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { mpName } from '@/features/listing-flow/format'
import { cn } from '@/lib/utils'
import { CHANGE_WORDS, changeView, sentWords } from './changes'
import { aboutSent, type MonitoringAlert } from './model'
import { useFold } from './use-fold'
import { ValueRow } from './value-row'

/** Fields in view before the button. */
const FOLD = 3

export function AlertChanges({ alert, level = 4, className }: { alert: Pick<MonitoringAlert, 'changes' | 'changes_cut' | 'lifecycle' | 'field_path' | 'marketplace'>; level?: 3 | 4; className?: string }) {
  const id = useId()
  const changes = alert.changes ?? []
  const fold = useFold(changes, FOLD)
  if (!changes.length) return null
  const sent = aboutSent(alert)
  const closed = alert.lifecycle === 'resolved' || alert.lifecycle === 'dismissed'
  // A closed alert keeps the value it told of: the listing can read otherwise by now.
  const words = sent ? sentWords(mpName(alert.marketplace)) : closed ? { ...CHANGE_WORDS, names: { first: 'Before', second: 'After' } } : CHANGE_WORDS
  const Head = `h${level}` as const
  return (
    <section aria-labelledby={id} className={cn('@container', className)} data-testid="alert-changes">
      <Head id={id} className="pb-2 text-body font-bold text-ink">
        {sent ? 'What is different' : 'What changed'}
      </Head>
      <ul className="border-b border-line">
        {fold.shown.map((c, i) => (
          <ValueRow key={`${i}-${c.field}`} label={c.label} view={changeView(c, words)} words={words} times level={level === 3 ? 4 : 5} headRef={fold.refAt(i)} testId="alert-change" />
        ))}
      </ul>
      {alert.changes_cut ? (
        <p className="mt-2 text-small text-ink-2" data-testid="changes-cut">
          More than {changes.length} fields {sent ? 'are different' : 'changed'}. Only the first {changes.length} are here.
        </p>
      ) : null}
      {fold.rest ? (
        <Button variant="secondary" size="sm" className="mt-2 max-sm:min-h-11!" onClick={fold.show} data-testid="changes-more">
          Show {fold.rest} more {fold.rest === 1 ? 'field' : 'fields'}
        </Button>
      ) : null}
    </section>
  )
}
