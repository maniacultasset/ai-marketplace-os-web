/**
 * The saves of the add form that are running in this tab, outside the form, as their photos already are
 * (./kept-photos.ts). Leaving the form does not stop the save. A form opened meanwhile must not start
 * from the half-written note of it (./guided-draft.ts `UnfinishedSave`): photos on their way would be asked
 * for again. So it shows the progress of this save, waits for its end, and goes on from what it left.
 */
import { onSessionEnd } from '@/api/session'
import type { UnfinishedSave } from './guided-draft'
import type { GuidedValues } from './guided-model'
import type { KeptPhotos } from './kept-photos'
import type { SaveOutcome, SavePhase, SaveSaid } from './use-guided-save'

/** What a save ended with, for the form that waited for it. */
export interface SaveEnd {
  kind: 'save' | 'write'
  photos: KeptPhotos
  /** Null: no product was made, and the draft is as it was. */
  saved: UnfinishedSave | null
  said: SaveSaid
  out: SaveOutcome | null
}

interface Now {
  phase: SavePhase | null
  saved: UnfinishedSave | null
}

export interface RunningSave {
  readonly kind: 'save' | 'write'
  /** The product was there before: this is another try. */
  readonly again: boolean
  readonly photos: KeptPhotos
  /** The answers it was started with. */
  readonly values: GuidedValues
  read: () => Now
  subscribe: (fn: () => void) => () => void
  /** A form is open and waits for the end, until the returned function runs. Told at once when it has ended. */
  wait: (onEnd: (end: SaveEnd) => void) => () => void
  isWaitedFor: () => boolean
  tell: (now: Partial<Now>) => void
  end: (end: Pick<SaveEnd, 'saved' | 'said' | 'out'>) => void
}

type Run = RunningSave & { tenantId: string | null }
/** The newest last. A photo may still go up on its own beside a save. */
const running = new Set<Run>()

/** The save of this brand and person that is running now, the newest one. */
export const savingNow = (tenantId: string | null, userId: string | null): RunningSave | null =>
  [...running].findLast((r) => r.tenantId === tenantId && r.photos.userId === userId) ?? null

/** The person let this product go: what still runs for it is not shown to a form that opens. */
export function letGoRunning(tenantId: string | null, productId: string): void {
  for (const r of running) if (r.tenantId === tenantId && r.read().saved?.product.id === productId) running.delete(r)
}

export function startSave(tenantId: string | null, { saved, ...from }: Pick<RunningSave, 'kind' | 'photos' | 'values'> & { saved: UnfinishedSave | null }): RunningSave {
  let now: Now = { phase: null, saved }
  let ended: SaveEnd | null = null
  const listeners = new Set<() => void>()
  const waiting = new Set<(end: SaveEnd) => void>()
  const run: Run = {
    ...from,
    tenantId,
    again: saved !== null,
    read: () => now,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    wait: (onEnd) => {
      if (ended) onEnd(ended)
      else waiting.add(onEnd)
      return () => waiting.delete(onEnd)
    },
    isWaitedFor: () => waiting.size > 0,
    tell: (next) => {
      now = { ...now, ...next }
      listeners.forEach((fn) => fn())
    },
    end: (with_) => {
      running.delete(run)
      ended = { ...with_, kind: from.kind, photos: from.photos }
      const told = [...waiting]
      waiting.clear()
      for (const fn of told) fn(ended)
    },
  }
  running.add(run)
  return run
}

onSessionEnd((reason) => {
  if (reason !== 'expired') running.clear()
})
