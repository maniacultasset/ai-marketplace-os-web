import { networkError } from '@/api/errors'

/** How long a request of the add form may take. A photo has its own limit (./use-guided-photos.ts). */
export const ANSWER_LIMIT_MS = 30_000

/**
 * The answer, or a network error once the time is up: it is a lost answer then, because the server may have done
 * the work. `ask` gets a signal that stops a request which has not gone out yet.
 */
export async function inTime<T>(ask: (signal: AbortSignal) => Promise<T>, ms = ANSWER_LIMIT_MS): Promise<T> {
  const limit = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // First, so that the error of the stopped request is not the one that is told.
      reject(networkError())
      limit.abort()
    }, ms)
  })
  try {
    return await Promise.race([ask(limit.signal), late])
  } finally {
    clearTimeout(timer)
  }
}
