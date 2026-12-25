import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Rule } from './labels'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, search: _search, ...rest }: { children: ReactNode; to: string; search?: unknown }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => true }))

const { RuleSheet } = await import('./rule-sheet')
const { RulesTable } = await import('./rules-table')
const { plainField, severityText } = await import('./labels')

const rule = (over: Partial<Rule> = {}): Rule =>
  ({
    id: '5eed0000-0000-4000-8000-000100010001',
    marketplace: 'amazon',
    category: 'tshirts',
    field: 'content.title',
    rule_type: 'max_length',
    severity: 'error',
    scope: 'platform',
    version: 1,
    enabled: true,
    ...over,
  }) as Rule

afterEach(cleanup)

describe('Marketplace rules, in the seller’s words', () => {
  it('names a field and what a rule means, never a path or "Error"', () => {
    expect(['content.title', 'content.bullets[*]', 'keywords.hidden_terms', '*', 'attributes.fabric_type'].map(plainField)).toEqual([
      'Title',
      'Key features',
      'Backend keywords',
      'All text fields',
      'Fabric type',
    ])
    expect([severityText('error'), severityText('warning')]).toEqual(['Must pass', 'Advice'])
  })

  it('the list says Must pass or Advice as quiet text, in the table and on the card', () => {
    const list = { rows: [rule(), rule({ id: 'b', severity: 'warning' })], data: {}, isPending: false, hasNextPage: false }
    render(<RulesTable list={list as never} filters={{}} onFiltersChange={vi.fn()} onOpenRule={vi.fn()} />)
    const table = screen.getByRole('table', { name: 'Rules' })
    expect(within(table).getByRole('columnheader', { name: 'If it fails' })).toBeTruthy()
    expect(within(table).getAllByText(/^(Must pass|Advice)$/).map((e) => e.textContent)).toEqual(['Must pass', 'Advice'])
    expect(screen.getAllByTestId('rule-card')[0]!.textContent).toContain('Must pass')
    expect(document.body.textContent).not.toMatch(/error/i)
  })

  it('the open rule keeps its codes in the closed support line', () => {
    render(<RuleSheet open rule={rule()} loading={false} onOpenChange={vi.fn()} onShowCategory={vi.fn()} />)
    const sheet = screen.getByTestId('rule-sheet')
    const support = within(sheet).getByTestId('support-details') as HTMLDetailsElement
    expect(support.open).toBe(false)
    for (const code of ['5eed0000-0000-4000-8000-000100010001', 'content.title', 'max_length']) expect(support.textContent).toContain(code)
    const said = sheet.textContent!.replace(support.textContent!, '')
    expect(said).not.toMatch(/content\.title|max_length|API|severity/i)
    expect(said).toContain('A listing that fails this cannot be sent.')
    expect(said.match(/Must pass/g)).toHaveLength(1)
    expect(within(sheet).getByTestId('rule-sheet-check').textContent).toBe('Check a draft')
  })
})
