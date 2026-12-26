import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishesHere, MOVE_ON_MS, useMoveOn } from './use-move-on'

const go = vi.fn()
function Harness() {
  const move = useMoveOn(go)
  return (
    <div>
      <div data-testid="screen" onKeyDown={(e) => finishesHere(e) && move.start()}>
        <input aria-label="First" />
        <input aria-label="Last" />
      </div>
      <button type="button" onClick={move.start}>
        Pick
      </button>
      <span>{move.moving ? 'moving' : 'still'}</span>
    </div>
  )
}
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const last = () => screen.getByLabelText('Last')

beforeEach(() => {
  vi.useFakeTimers()
  go.mockReset()
  render(<Harness />)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the pause before the next screen', () => {
  it('waits, shows it, then goes once', () => {
    fireEvent.click(screen.getByText('Pick'))
    expect(screen.getByText('moving')).toBeTruthy()
    pass(MOVE_ON_MS - 1)
    expect(go).not.toHaveBeenCalled()
    pass(1)
    expect(go).toHaveBeenCalledTimes(1)
    expect(screen.getByText('still')).toBeTruthy()
    pass(5000)
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('the key that starts it does not stop it', () => {
    fireEvent.keyDown(last(), { key: 'Enter' })
    pass(MOVE_ON_MS)
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('a key, a tap, or going into a box stops it', () => {
    const stops = [() => fireEvent.keyDown(document.body, { key: 'a' }), () => fireEvent.pointerDown(document.body), () => fireEvent.focusIn(screen.getByLabelText('First'))]
    for (const stop of stops) {
      fireEvent.click(screen.getByText('Pick'))
      pass(100)
      stop()
      expect(screen.getByText('still')).toBeTruthy()
      pass(5000)
      expect(go).not.toHaveBeenCalled()
    }
  })

  it('focus that goes back to a button after a choice does not stop it', () => {
    fireEvent.click(screen.getByText('Pick'))
    pass(50)
    fireEvent.focusIn(screen.getByText('Pick'))
    pass(MOVE_ON_MS)
    expect(go).toHaveBeenCalledTimes(1)
  })
})

describe('Enter and Tab in a box', () => {
  const starts = (el: Element, init: object) => {
    fireEvent.keyDown(el, init)
    const moving = !!screen.queryByText('moving')
    pass(1)
    if (moving) fireEvent.keyDown(document.body, { key: 'x' })
    return moving
  }
  it('finish the screen in the last box only', () => {
    expect(starts(last(), { key: 'Enter' })).toBe(true)
    expect(starts(last(), { key: 'Tab' })).toBe(true)
    expect(starts(screen.getByLabelText('First'), { key: 'Enter' })).toBe(false)
    expect(starts(screen.getByLabelText('First'), { key: 'Tab' })).toBe(false)
  })
  it('do not when going back, held down, while a word is being composed, or when a list took the key', () => {
    expect(starts(last(), { key: 'Tab', shiftKey: true })).toBe(false)
    expect(starts(last(), { key: 'Enter', repeat: true })).toBe(false)
    expect(starts(last(), { key: 'Enter', isComposing: true })).toBe(false)
    last().addEventListener('keydown', (e) => e.preventDefault(), { once: true })
    expect(starts(last(), { key: 'Enter' })).toBe(false)
    expect(starts(last(), { key: 'a' })).toBe(false)
  })
})
