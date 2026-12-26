import { expect, it } from 'vitest'
import { isShortcut } from './shortcut'

const press = (key: string | undefined, held: { metaKey?: boolean; ctrlKey?: boolean } = {}) =>
  ({ key, metaKey: false, ctrlKey: false, ...held }) as KeyboardEvent

it('reads Cmd or Ctrl with the letter, in either case', () => {
  expect(isShortcut(press('k', { metaKey: true }), 'k')).toBe(true)
  expect(isShortcut(press('K', { ctrlKey: true }), 'k')).toBe(true)
  expect(isShortcut(press('k'), 'k')).toBe(false)
  expect(isShortcut(press('s', { metaKey: true }), 'k')).toBe(false)
})

it('takes the keydown with no key that browser autofill sends', () => {
  expect(isShortcut(press(undefined), 'k')).toBe(false)
  expect(isShortcut(press(undefined, { metaKey: true }), 'k')).toBe(false)
})
