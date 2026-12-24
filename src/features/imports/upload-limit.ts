/**
 * The sentence for a refused upload or row retry (429). The backend answers the cap of two running
 * uploads and the request limit with the same code, and both carry Retry-After, so the text must be
 * true for either.
 */
export function uploadLimitMessage(retryAfter: number | null): string {
  const wait = retryAfter === null ? 'try again shortly' : `try again in ${retryAfter} ${retryAfter === 1 ? 'second' : 'seconds'}`
  return `Kuinn runs two uploads at a time. Wait for one to finish. If none is running, ${wait}.`
}
