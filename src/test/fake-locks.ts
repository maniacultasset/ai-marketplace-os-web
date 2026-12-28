/** `navigator.locks` for tests: jsdom has none. One manager stands for the browser, shared by its tabs. */
export function fakeLocks() {
  const held = new Map<string, { free: () => void; steal: () => void }>()
  const request = (name: string, options: LockOptions, run: (lock: Lock | null) => unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      queueMicrotask(async () => {
        const holder = held.get(name)
        if (holder && options.ifAvailable) return resolve(await run(null))
        if (holder && options.steal) holder.steal()
        const mine = {
          free: () => held.get(name) === mine && held.delete(name),
          steal: () => {
            held.delete(name)
            reject(new DOMException('stolen', 'AbortError'))
          },
        }
        held.set(name, mine)
        const out = await run({ name, mode: 'exclusive' })
        mine.free()
        resolve(out)
      })
    })
  return { request } as unknown as LockManager
}
