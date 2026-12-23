import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Issue } from './model'

vi.mock('@/lib/auth', () => ({ useSession: () => ({ tenantId: 't' }) }))

const { DismissIssueButton } = await import('./dismiss-issue')

afterEach(cleanup)

const open = async (source: string) => {
  const issue = { id: 'i1', listing_id: 'l1', source, status: 'open', severity: 'warning', error_code: 'HEALTH_CONTENT_WEAK', message: 'Add the main keyword.', field_path: 'content.title' }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DismissIssueButton issue={issue as unknown as Issue} />
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByTestId('issue-dismiss'))
  return (await screen.findByTestId('dismiss-dialog')).textContent
}

describe('when a dismissed warning comes back', () => {
  it('a health warning: only as a Critical', async () => {
    const text = await open('health')
    expect(text).toContain('comes back only if a later scan finds it is Critical.')
    expect(text).not.toContain('finds it again')
  })

  it('any other warning: when a later check finds it again', async () => {
    expect(await open('rules_engine')).toContain('comes back if a later check finds it again.')
  })
})
