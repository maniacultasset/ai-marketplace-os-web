import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { TooltipProvider } from '@/components/ui/tooltip'

const s = vi.hoisted(() => ({ flipkart: null as null | { status: string }, paused: false, start: vi.fn(), navigate: vi.fn(), toast: vi.fn() }))
vi.mock('@tanstack/react-router', async (orig) => ({ ...(await orig<object>()), useNavigate: () => s.navigate }))
vi.mock('sonner', async (orig) => ({ ...(await orig<object>()), toast: { error: s.toast } }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => s.paused }))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => true }))
vi.mock('./api', () => ({ useListOn: () => ({ start: s.start, isPending: false }) }))
vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () => ({ data: { live: { amazon: null, flipkart: s.flipkart } }, isError: false }),
}))

const { ListOnButton } = await import('./list-on')

afterEach(cleanup)

const view = (marketplace: 'amazon' | 'flipkart') =>
  render(
    <TooltipProvider>
      <ListOnButton productId="p1" marketplace={marketplace} />
    </TooltipProvider>,
  )

describe('ListOnButton', () => {
  it('Flipkart is an honest Coming soon until it is connected', () => {
    view('flipkart')
    const b = screen.getByTestId('list-on-flipkart')
    expect(b.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByText('Connecting Flipkart is coming soon. Flipkart listings open once it is connected.')).toBeTruthy()
  })

  it('a connected Flipkart can be listed', () => {
    s.flipkart = { status: 'active' }
    view('flipkart')
    const b = screen.getByTestId('list-on-flipkart') as HTMLButtonElement
    expect(b.getAttribute('aria-disabled')).toBeNull()
    expect(b.disabled).toBe(false)
    s.flipkart = null
  })

  it('says it only writes: "Write for Amazon", and nothing is sent until you approve', () => {
    view('amazon')
    const b = screen.getByTestId('list-on-amazon')
    expect(b.textContent).toBe('Write for Amazon')
    expect(b.textContent).not.toMatch(/List on/)
    expect(b.getAttribute('title')).toBe('Nothing is sent until you approve.')
  })

  it('Amazon can start a draft before it is connected', () => {
    view('amazon')
    expect((screen.getByTestId('list-on-amazon') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a photo that does not agree with the details: it says so once, with the way to the question', () => {
    s.start.mockImplementation((_p: string, _m: string, on: { onError: (e: unknown) => void }) => on.onError(new ApiError({ type: 'IMAGE_NON_COMPLIANT', status: 409, message: 'm' })))
    view('amazon')
    fireEvent.click(screen.getByTestId('list-on-amazon'))
    expect(s.toast).toHaveBeenCalledTimes(1)
    const [text, { action }] = s.toast.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }]
    expect(text).toBe('Your photo and your details do not match. Answer the question on the photo first.')
    expect(action.label).toBe('Go to photos')
    action.onClick()
    expect(s.navigate).toHaveBeenCalledWith({ to: '/products/$productId', params: { productId: 'p1' }, search: { tab: 'media', ask: 'photo' } })
  })

  it('waits with the reason while AI drafting is paused', () => {
    s.paused = true
    view('amazon')
    expect(screen.getByTestId('list-on-amazon').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByText(/AI is paused. Try again once it is back/)).toBeTruthy()
    s.paused = false
  })
})
