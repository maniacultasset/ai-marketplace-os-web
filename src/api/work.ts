/**
 * A piece of work belongs to the brand and person it began with.
 *
 * The API client reads the session when it sends a request. Work that sends one after a wait (an
 * earlier request, a file, a queue) can outlive a brand switch or a new sign-in in this tab, and its
 * next request would go out for the other brand. So work with more than one step starts here and
 * sends its later steps through `send`:
 *
 *   const work = startWork()
 *   const product = await create(body)
 *   await work.send(() => uploadPhoto(product.id))
 *
 * Once the brand or person changes the work is over: `send` throws SESSION_CHANGED before anything
 * is sent, also after a switch back. A new token for the same brand and person changes nothing.
 * One request needs none of this: `authFetch` (client.ts) holds each request, and its replays after
 * a refresh or a login code, to the session it began with.
 */
import { sessionChangedError, type ApiError } from './errors'
import { getSession, getSessionNo } from './session'

export interface Work {
  /** Send the next step, or throw SESSION_CHANGED when the brand or person is another one now. */
  send: <T>(step: () => Promise<T>) => Promise<T>
  /** The brand or person changed: send nothing more, and leave the screen to the new session. */
  isOver: () => boolean
}

const stopListeners = new Set<() => void>()

/** Called when a request was held back while someone is signed in, to tell them (main.tsx). */
export function onWorkStopped(fn: () => void) {
  stopListeners.add(fn)
  return () => stopListeners.delete(fn)
}

/** The error for a request that is not sent. After a sign out there is no one to tell. */
export function stopWork(): ApiError {
  if (getSession().status === 'authenticated') stopListeners.forEach((fn) => fn())
  return sessionChangedError()
}

export function startWork(): Work {
  const began = getSessionNo()
  const isOver = () => getSessionNo() !== began
  return {
    isOver,
    send: async (step) => {
      if (isOver()) throw stopWork()
      return step()
    },
  }
}
