import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/features/assist/flags', async (orig) => ({ ...(await orig<object>()), useLampsEnabled: () => ({ enabled: false, pending: false }) }))
const post = vi.fn()
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { GET: () => new Promise(() => {}), POST: (...a: unknown[]) => post(...a) },
}))

const { UploadForm } = await import('./upload-form')

const refuse = (headers: Record<string, string>) => {
  const error = { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'req-cap', details: null, error_report: null } }
  return Promise.resolve({ data: undefined, error, response: new Response(JSON.stringify(error), { status: 429, headers }) })
}

async function uploadRefused(headers: Record<string, string>) {
  post.mockReturnValue(refuse(headers))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <UploadForm />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  await userEvent.upload(screen.getByLabelText('CSV file'), new File(['seller_sku\nA\n'], 'a.csv', { type: 'text/csv' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Upload the file' }))
  return (await screen.findByTestId('upload-problem')).textContent
}

beforeEach(() => post.mockReset())
afterEach(cleanup)

describe('UploadForm: a refused third upload (429)', () => {
  it('names the two-upload limit although the answer carries Retry-After', async () => {
    const text = await uploadRefused({ 'Retry-After': '30' })
    expect(text).toContain('Kuinn runs two uploads at a time. Wait for one to finish. If none is running, try again in 30 seconds.')
    expect(text).toContain('req-cap')
  })

  it('says the same without a number when no wait was sent', async () => {
    expect(await uploadRefused({})).toContain('Kuinn runs two uploads at a time. Wait for one to finish. If none is running, try again shortly.')
  })
})
