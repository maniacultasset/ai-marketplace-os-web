import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

// The owner approval card reads the brand; it has its own tests (team-account/owner-approval-setting.test.tsx).
vi.mock('@/features/team-account/owner-approval-setting', () => ({ OwnerApprovalSetting: () => <div data-testid="owner-approval" /> }))
// The auto-fix card reads the brand too; it has its own tests (./auto-fix-setting.test.tsx).
vi.mock('./auto-fix-setting', () => ({ AutoFixSetting: () => <div data-testid="autonomy-auto-fix" /> }))

const { AutonomySettings } = await import('./autonomy')

afterEach(cleanup)

describe('AutonomySettings', () => {
  it('describes the live auto-fix (prod QA 9 Nov: it said Coming soon while SI11 runs)', () => {
    render(
      <TooltipProvider>
        <AutonomySettings />
      </TooltipProvider>,
    )
    // Both switches and the approval rule are in view; what cannot be changed is one click away.
    expect(screen.getByTestId('autonomy-auto-fix')).toBeTruthy()
    expect(screen.getByTestId('owner-approval')).toBeTruthy()
    expect(screen.getByText('Approval is always on')).toBeTruthy()
    const more = screen.getByRole('button', { name: 'What Kuinn does on its own' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('autonomy-retry')).toBeNull()
    fireEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('autonomy-retry').textContent).toContain('3 automatic tries, then Kuinn stops and asks you.')
    expect(screen.getByTestId('autonomy-approval-detail').textContent).toContain('a person approves every listing before it is sent')
    expect(screen.getByRole('radio', { name: 'Approval mode' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('Choose what Kuinn fixes')).toBeTruthy()
    expect(screen.getByText('Tell me about tasks by')).toBeTruthy()
    expect(screen.queryAllByRole('switch')).toHaveLength(0)
  })

  it('lists each marketplace on one line with one separator, no stray comma (prod 16 Nov)', () => {
    render(
      <TooltipProvider>
        <AutonomySettings />
      </TooltipProvider>,
    )
    fireEvent.click(screen.getByTestId('autonomy-more'))
    const line = screen.getByTestId('autonomy-per-marketplace').textContent ?? ''
    expect(line).not.toContain(',')
    expect(line).toMatch(/^Amazon: Approval required( · [A-Za-z]+: Approval required)*$/)
  })
})
