import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SupportDetails } from './support-details'

afterEach(cleanup)

describe('SupportDetails', () => {
  it('keeps codes in a closed line, each with its copy button inside', () => {
    render(<SupportDetails rows={[{ label: 'Brand ID', value: '0b1c2d3e', copy: 'brand ID', testId: 'account-brand-id' }]} />)
    const line = screen.getByTestId<HTMLDetailsElement>('support-details')
    expect(line.open).toBe(false)
    expect(line.querySelector('summary')!.textContent).toBe('Details for support')
    line.open = true
    expect(screen.getByTestId('account-brand-id').textContent).toBe('0b1c2d3e')
    expect(line.contains(screen.getByRole('button', { name: 'Copy brand ID' }))).toBe(true)
  })
})
