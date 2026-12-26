/**
 * Cmd or Ctrl with `letter`. A browser that fills in a saved address sends a `keydown` that has no
 * `key`, whatever the types say, so it is read as no shortcut.
 */
export function isShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>, letter: string): boolean {
  const key: string | undefined = e.key
  return (e.metaKey || e.ctrlKey) && key?.toLowerCase() === letter
}
