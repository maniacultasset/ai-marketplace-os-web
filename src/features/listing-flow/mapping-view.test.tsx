import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ErrorItem } from './gates'
import type { MappingRow } from './mapping'

vi.mock('@tanstack/react-router', () => ({ Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a> }))
const { FieldCell, OtherFindings, StateCell } = await import('./mapping-view')

afterEach(cleanup)

const finding = (field: string): ErrorItem => ({
  auto_fixable: false,
  error_code: 'REQUIRED_FIELD_MISSING',
  field,
  message: 'selling_price is required to list the item for sale on Amazon.',
  retryable: false,
  severity: 'error',
  source: 'amazon_adapter',
})

it('Other findings names the field in plain words, once for all its sizes', () => {
  render(
    <TooltipProvider>
      <OtherFindings items={[finding('variants[K-S].facts.selling_price'), finding('variants[K-M].facts.selling_price')]} productId="p1" />
    </TooltipProvider>,
  )
  const card = screen.getByTestId('other-findings')
  expect(card.textContent).toContain('Selling price is required to list the item for sale on Amazon.')
  expect(card.textContent).not.toMatch(/selling_price/i)
  expect(within(card).getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByTestId('finding-skus').textContent).toBe('On 2 sizes and colours: K-S, K-M')
})

const row = (over: Partial<MappingRow> = {}): MappingRow => ({ path: 'attributes.fabric_type', key: 'fabric_type', yourValue: 'Cotton', marketplaceField: null, rule: 'Required', ruleTypes: [], state: 'passed', findings: [], ...over }) as MappingRow
const cells = (r: MappingRow) => {
  const { container } = render(
    <TooltipProvider>
      <FieldCell row={r} />
      <StateCell row={r} />
    </TooltipProvider>,
  )
  return container
}

it('a value with no field reads Not matched, and never as passed', () => {
  const c = cells(row())
  expect(c.textContent).toContain('Not matched')
  expect(within(c).getByLabelText('Fabric type: Not checked yet')).toBeTruthy()
  expect(within(c).queryByLabelText(/Passed/)).toBeNull()
  cleanup()
  // A problem on it stays a problem.
  expect(within(cells(row({ state: 'blocked' }))).getByLabelText('Fabric type: Blocked')).toBeTruthy()
})

it('a missing value says it is not sent, without its own hint; a matched one is named in plain words', () => {
  const hint = { ...finding('attributes.fabric_type'), message: 'Recommended attribute fabric_type is missing' }
  const c = cells(row({ yourValue: null, state: 'warning', findings: [hint] }))
  expect(c.textContent).toContain('Not sent, no value yet')
  expect(c.textContent).not.toMatch(/Recommended|Not matched/)
  cleanup()
  expect(cells(row({ marketplaceField: { name: 'fabric_type', value: 'Cotton' } })).textContent).toContain('Fabric type: Cotton')
})
