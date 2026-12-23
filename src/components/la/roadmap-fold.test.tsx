import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RoadmapFoldItem } from './roadmap-fold'

afterEach(cleanup)

const view = (holdsSelected: boolean) => (
  <ul>
    <RoadmapFoldItem holdsSelected={holdsSelected}>
      <li>row</li>
    </RoadmapFoldItem>
  </ul>
)

describe('RoadmapFoldItem', () => {
  it('opens by itself for a selected row inside it, and can still be closed', () => {
    const { rerender } = render(view(false))
    expect(screen.queryByText('row')).toBeNull()
    rerender(view(true))
    expect(screen.getByText('row')).toBeTruthy()
    fireEvent.click(screen.getByTestId('roadmap-fold'))
    expect(screen.queryByText('row')).toBeNull()
  })
})
