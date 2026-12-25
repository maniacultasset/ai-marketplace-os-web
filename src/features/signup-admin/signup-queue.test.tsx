import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

const base = {
  brand_name: 'Anokhi Handloom and Block Print Collective',
  website: 'https://anokhi.example',
  owner_name: 'Meera Nair',
  email: 'meera@anokhi.example',
  phone: '+91 98200 11223',
  status: 'pending',
  created_at: '2026-12-24T06:00:00Z',
}
const rows = [
  { id: 'a', ...base },
  { id: 'b', ...base, brand_name: 'Bandhej', status: 'rejected', reason: 'Send your GSTIN.', decided_at: '2026-12-24T07:00:00Z' },
]
vi.mock('./api', () => ({ useSignupQueue: () => ({ rows, data: {}, isPending: false, hasNextPage: false }) }))
vi.mock('./approve-dialog', () => ({ ApproveDialog: ({ open, request }: { open: boolean; request: { id: string } | null }) => (open ? <p>Approving {request!.id}</p> : null) }))
vi.mock('./reject-dialog', () => ({ RejectDialog: () => null }))
vi.mock('./ask-dialog', () => ({ AskDialog: () => null }))

const { SignupQueue } = await import('./signup-queue')

afterEach(cleanup)

describe('Sign-up requests below 1280px', () => {
  it('each request is a card with its decisions in view, and a decided one has none', async () => {
    render(
      <TooltipProvider>
        <SignupQueue tab="all" onTabChange={vi.fn()} />
      </TooltipProvider>,
    )
    const [waiting, decided] = screen.getAllByTestId('signup-card')
    expect(within(waiting!).getByTestId('signup-row-brand').textContent).toBe(base.brand_name)
    for (const text of ['meera@anokhi.example', 'anokhi.example', 'Meera Nair']) expect(waiting!.textContent).toContain(text)
    expect(within(waiting!).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      `Ask ${base.brand_name} a question`,
      `Reject ${base.brand_name}`,
      `Approve ${base.brand_name}`,
    ])
    expect(within(decided!).getByTestId('signup-row-status').textContent).toContain('Rejected')
    expect(decided!.textContent).toContain('Send your GSTIN.')
    expect(within(decided!).queryByRole('button')).toBeNull()
    await userEvent.click(within(waiting!).getByTestId('signup-approve'))
    expect(screen.getByText('Approving a')).toBeTruthy()
  })
})
