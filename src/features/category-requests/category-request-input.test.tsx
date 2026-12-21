/**
 * W3C-43: "My category isn’t here" request input. Hidden while the capability is false (no
 * request), one Idempotency-Key per intent, calm 501/404/429 answers, and the words never in a URL.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({
  enabled: true,
  calls: [] as { path: string; init: { params: { header: Record<string, string> }; body: unknown } }[],
  answers: [] as { status: number; retryAfter?: string }[],
}))

vi.mock('@/features/brand/api', async (orig) => ({
  ...(await orig<object>()),
  useBrandProfile: () => ({ data: { data: { capabilities: { category_requests_enabled: s.enabled } } } }),
}))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    POST: async (path: string, init: (typeof s.calls)[number]['init']) => {
      s.calls.push({ path, init })
      const a = s.answers.shift() ?? { status: 201 }
      const headers = a.retryAfter ? { 'Retry-After': a.retryAfter } : undefined
      if (a.status === 201) {
        const body = init.body as { words: string; product_id: string | null }
        const data = { id: 'r1', words: body.words, product_id: body.product_id, created_at: '2026-12-14T10:00:00Z', updated_at: '2026-12-14T10:00:00Z' }
        return { data, response: new Response(null, { status: 201 }) }
      }
      const type = { 404: 'NOT_FOUND', 409: 'IDEMPOTENCY_KEY_REUSED', 429: 'RATE_LIMITED', 501: 'NOT_IMPLEMENTED' }[a.status as 404] ?? 'INTERNAL_ERROR'
      return { error: { error: { type, status: a.status, message: 'x' } }, response: new Response(null, { status: a.status, headers }) }
    },
  },
}))

const { CategoryRequestInput } = await import('./category-request-input')

function renderInput(productId: string | null = null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <CategoryRequestInput id="req" productId={productId} />
    </QueryClientProvider>,
  )
}

const input = () => screen.getByLabelText(/Tell us your category/)
const keyOf = (i: number) => s.calls[i]!.init.params.header['Idempotency-Key']

beforeEach(() => {
  s.enabled = true
  s.calls = []
  s.answers = []
})
afterEach(cleanup)

describe('CategoryRequestInput', () => {
  it('renders nothing and sends nothing while category requests are off for the brand', () => {
    s.enabled = false
    const { container } = renderInput()
    expect(container.innerHTML).toBe('')
    expect(s.calls).toHaveLength(0)
  })

  it('posts the trimmed words with an Idempotency-Key, in the body only, and says they never reach AI prompts', async () => {
    const before = window.location.href
    renderInput('3f0c2a8e-5b7d-4e1f-8a9c-0d1e2f3a4b5c')
    expect(screen.getByTestId('req-hint').textContent).toBe('We read these to choose the next categories. What you type here is never used in AI prompts.')
    await userEvent.type(input(), '  Nehru jackets ')
    await userEvent.click(screen.getByTestId('req-send'))
    await waitFor(() => expect(screen.getByTestId('req-status').textContent).toBe('Thanks. We saved “Nehru jackets”.'))
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0]!.path).toBe('/catalog/category-requests')
    expect(s.calls[0]!.init.body).toEqual({ words: 'Nehru jackets', product_id: '3f0c2a8e-5b7d-4e1f-8a9c-0d1e2f3a4b5c' })
    expect(keyOf(0)).toMatch(/^[\x21-\x7E]{1,255}$/)
    expect(s.calls[0]!.path).not.toContain('Nehru')
    expect(window.location.href).toBe(before)
  })

  it('keeps the key for a retry of the same words and takes a new one for new words', async () => {
    s.answers = [{ status: 500 }, { status: 201 }, { status: 201 }]
    renderInput()
    await userEvent.type(input(), 'Nehru jackets')
    await userEvent.click(screen.getByTestId('req-send'))
    await screen.findByTestId('req-refusal')
    await userEvent.click(screen.getByTestId('req-send'))
    await screen.findByText(/We saved/)
    expect(keyOf(1)).toBe(keyOf(0))
    await userEvent.type(input(), ' (men)')
    await userEvent.click(screen.getByTestId('req-send'))
    await waitFor(() => expect(s.calls).toHaveLength(3))
    expect(keyOf(2)).not.toBe(keyOf(1))
    expect(s.calls[2]!.init.body).toEqual({ words: 'Nehru jackets (men)', product_id: null })
  })

  it('takes a new key after a 409', async () => {
    s.answers = [{ status: 409 }, { status: 201 }]
    renderInput()
    await userEvent.type(input(), 'Nehru jackets')
    await userEvent.click(screen.getByTestId('req-send'))
    expect((await screen.findByTestId('req-refusal')).textContent).toBe('That didn’t go through. Send it again.')
    expect(screen.queryByRole('alert')).toBeNull()
    await userEvent.click(screen.getByTestId('req-send'))
    await waitFor(() => expect(s.calls).toHaveLength(2))
    expect(keyOf(1)).not.toBe(keyOf(0))
  })

  it.each([501, 404])('answers %i calmly, puts the input away and moves focus to the message', async (status) => {
    s.answers = [{ status }]
    renderInput()
    await userEvent.type(input(), 'Nehru jackets{Enter}')
    const closed = await screen.findByTestId('req-closed')
    expect(closed.textContent).toBe('Category requests aren’t open for your brand right now. You can still save the product without a category.')
    expect(screen.queryByLabelText(/Tell us your category/)).toBeNull()
    expect(document.activeElement).toBe(closed)
  })

  it('reads a 404 for a sent product as that product, keeps the input and never says requests are closed', async () => {
    s.answers = [{ status: 404 }]
    renderInput('3f0c2a8e-5b7d-4e1f-8a9c-0d1e2f3a4b5c')
    await userEvent.type(input(), 'Nehru jackets')
    await userEvent.click(screen.getByTestId('req-send'))
    expect((await screen.findByTestId('req-refusal')).textContent).toBe('That product isn’t in your catalog any more, so this wasn’t saved.')
    expect(screen.getByTestId('req-refusal').getAttribute('role')).toBe('alert')
    expect(screen.queryByTestId('req-closed')).toBeNull()
    expect(input()).toBeTruthy()
  })

  it('after a save keeps Send focusable and sends the same words only once, by click or Enter', async () => {
    renderInput()
    await userEvent.type(input(), 'Nehru jackets')
    const send = screen.getByTestId('req-send') as HTMLButtonElement
    await userEvent.click(send)
    await screen.findByText(/We saved/)
    expect(send.disabled).toBe(false)
    expect(send.getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(send)
    await userEvent.type(input(), '{Enter}')
    expect(s.calls).toHaveLength(1)
  })

  it('says when to try again after a 429, from Retry-After', async () => {
    s.answers = [{ status: 429, retryAfter: String(4 * 3600) }]
    renderInput()
    await userEvent.type(input(), 'Nehru jackets')
    await userEvent.click(screen.getByTestId('req-send'))
    expect((await screen.findByTestId('req-refusal')).textContent).toBe('You’ve sent the most requests for today. Try again in about 4 hours.')
    // A wait is calm: read out from the status line that is always there, never an alert.
    expect(screen.getByTestId('req-status').contains(screen.getByTestId('req-refusal'))).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sends nothing for blank or over-long words, and Enter never submits a surrounding form', async () => {
    const onSubmit = vi.fn((e: Event) => e.preventDefault())
    const qc = new QueryClient()
    render(
      <QueryClientProvider client={qc}>
        <form onSubmit={(e) => onSubmit(e.nativeEvent)}>
          <CategoryRequestInput id="req" />
        </form>
      </QueryClientProvider>,
    )
    expect((screen.getByTestId('req-send') as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(input(), `${'a'.repeat(121)}{Enter}`)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(s.calls).toHaveLength(0)
    expect(screen.getByText('Keep it to 120 characters. This is 121.')).toBeTruthy()
  })
})
