import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { TooltipProvider } from '@/components/ui/tooltip'
import { signInTo } from '@/test/two-brands'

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

  // One press blurs the field (a save) and clicks the button (a second save, queued behind it).
  const pressContinue = (box: HTMLElement) => {
    fireEvent.blur(box)
    fireEvent.click(screen.getByTestId('setup-continue'))
  }
  const newer = (over: object) => {
    save.mockRejectedValueOnce(new ApiError({ type: 'STALE_VERSION', status: 409, message: 'stale' }))
    save.mockImplementation(({ body }: { body: object }) => Promise.resolve({ data: { ...profile.data, ...over, ...body }, etag: '"t3"' }))
    latest.mockResolvedValue({ data: { ...profile.data, ...over }, etag: '"t2"' })
  }

  it('one press after someone renamed the brand saves only my change and never the old name', async () => {
    newer({ name: 'Loomline India' })
    show(<BrandStep />)
    const box = screen.getByRole('textbox', { name: LABEL })
    fireEvent.change(box, { target: { value: 'Warm' } })
    pressContinue(box)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1]![0]).toEqual({ body: { tone: 'Warm' }, etag: '"t2"' })
  })

  it('a save that waits for the one before it is not sent for another brand', async () => {
    newer({ name: 'Loomline India' })
    latest.mockImplementation(async () => {
      signInTo('t2')
      return { data: { ...profile.data, name: 'Loomline India' }, etag: '"t2"' }
    })
    show(<BrandStep />)
    const box = screen.getByRole('textbox', { name: LABEL })
    fireEvent.change(box, { target: { value: 'Warm' } })
    pressContinue(box)
    await waitFor(() => expect(latest).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('one press never decides a conflict the person has not seen yet', async () => {
    newer({ tone: 'Bold' })
    show(<BrandStep />)
    const box = screen.getByRole('textbox', { name: LABEL })
    fireEvent.change(box, { target: { value: 'Warm' } })
    pressContinue(box)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('You both changed'))
    await new Promise((r) => setTimeout(r, 50))
    expect(save).toHaveBeenCalledTimes(1)
    // The press takes them to the banner, which can be off screen on a phone.
    expect(document.activeElement?.id).toBe('setup-stale')
    // Now that it is on the screen, pressing again is the person's own answer.
    fireEvent.click(screen.getByTestId('setup-continue'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1]![0]).toMatchObject({ body: { tone: 'Warm' } })
  })

  it('taking the other value and saving again settles the conflict', async () => {
    newer({ tone: 'Bold' })
    show(<BrandStep />)
    const box = screen.getByRole('textbox', { name: LABEL })
    fireEvent.change(box, { target: { value: 'Warm' } })
    fireEvent.blur(box)
    await screen.findByRole('alert')
    fireEvent.change(box, { target: { value: 'Bold' } })
    fireEvent.click(screen.getByTestId('setup-continue'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(save).toHaveBeenCalledTimes(1)
  })
})

describe('Settings > Brand profile', () => {
  it('uses the same label for the same box', () => {
    show(<ProfileEditor profile={profile as never} canEdit />)
    const box = screen.getByRole('textbox', { name: LABEL })
    fireEvent.change(box, { target: { value: 'Warm' } })
    expect(screen.getByTestId('brand-save-status').textContent).toBe('Unsaved: how your listings sound')
  })

  it('shows the save bar only while there is something to save, and still says "All changes saved"', () => {
    show(<ProfileEditor profile={profile as never} canEdit />)
    const box = screen.getByRole('textbox', { name: LABEL })
    const said = screen.getByTestId('brand-save-status')
    expect(said.textContent).toBe('All changes saved')
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()
    fireEvent.change(box, { target: { value: 'Warm' } })
    expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByTestId('brand-save-bar').textContent).toBe('Unsaved: how your listings sound')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()
    // The same line all along, so a screen reader hears each change.
    expect(screen.getByTestId('brand-save-status')).toBe(said)
    expect(said.textContent).toBe('All changes saved')
  })
})
