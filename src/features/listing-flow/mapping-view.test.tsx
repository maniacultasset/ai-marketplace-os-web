import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ErrorItem } from './gates'

vi.mock('@tanstack/react-router', () => ({ Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a> }))
const { OtherFindings } = await import('./mapping-view')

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
