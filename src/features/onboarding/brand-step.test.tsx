import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { TooltipProvider } from '@/components/ui/tooltip'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
const profile = { data: { name: 'Loomline', slug: 'loomline', status: 'active', tone: null, guidelines: [], glossary: {} }, etag: '"t1"' }
const save = vi.fn()
const latest = vi.fn()
vi.mock('@/features/brand/api', () => ({
  fetchProfile: () => latest(),
  useBrandProfile: () => ({ data: profile, isPending: false, error: null }),
  useSaveProfile: () => ({ mutateAsync: save, isPending: false }),
}))
vi.mock('@/features/products/api', () => ({
  useBrandManufacturer: () => ({ data: { data: { brand_description: null, brand_voice: null }, etag: '"v1"' }, isPending: false, error: null }),
  useSaveBrandManufacturer: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const { BrandStep } = await import('./brand-step')
const { ProfileEditor } = await import('@/features/brand/profile-editor')

const LABEL = 'How should your listings sound? (optional)'
const show = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>{ui}</TooltipProvider>
    </QueryClientProvider>,
  )

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {}
  save.mockReset()
  latest.mockReset()
})
afterEach(cleanup)

describe('setup step 1', () => {
  it('has one primary button, Save and continue; the questions are a second way in', () => {
    show(<BrandStep />)
    const primary = screen.getAllByRole('button').filter((b) => ['default', 'primary'].includes(b.getAttribute('data-variant') ?? 'default'))
    expect(primary.map((b) => b.textContent)).toEqual(['Save and continue'])
    expect(screen.getByRole('button', { name: 'Answer the questions' }).getAttribute('data-variant')).toBe('secondary')
  })

  it('asks how the listings should sound, marked optional, and the footer uses the same words', () => {
    show(<BrandStep />)
    expect(screen.getByRole('textbox', { name: LABEL })).toBeTruthy()
    expect(screen.getByTestId('setup-footer-status').textContent).toBe('Brand name and how your listings sound save automatically.')
    expect(document.body.textContent).not.toMatch(/brand voice/i)
  })

  it('when two people changed it, the banner names it in a plain sentence', async () => {
    save.mockRejectedValueOnce(new ApiError({ type: 'STALE_VERSION', status: 409, message: 'stale' }))
    latest.mockResolvedValue({ data: { ...profile.data, tone: 'Bold' }, etag: '"t2"' })
    show(<BrandStep />)
    const box = screen.getByRole('textbox', { name: LABEL })
    fireEvent.change(box, { target: { value: 'Warm' } })
    fireEvent.blur(box)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('You both changed how your listings sound: check it, then save again.'))
  })
})

describe('Settings > Brand profile', () => {
  it('uses the same label for the same box', () => {
    show(<ProfileEditor profile={profile as never} canEdit />)
    const box = screen.getByRole('textbox', { name: LABEL })
    fireEvent.change(box, { target: { value: 'Warm' } })
    expect(screen.getByTestId('brand-save-status').textContent).toBe('Unsaved: how your listings sound')
  })
})
