/** The dialog under a real router: where the keyboard goes on, Back during a save, and the ⌘K shortcut. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useSearch } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const party = { legal_name: 'Asha Textiles', address_line1: '12 Mill Road', address_line2: null, city: 'Surat', state_code: 'GJ', postal_code: '395002', country_code: 'IN', gstin: null }
const { get, patch } = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<object>()), api: { GET: get, PATCH: patch } }))

const { BrandManufacturerDialog } = await import('./brand-manufacturer-dialog')

const reply = (etag: string) => {
  const data = { default_manufacturer: party, updated_at: null }
  return { data, error: undefined, response: new Response(JSON.stringify(data), { headers: { ETag: etag } }) }
}

/** The add form: its screens share one path, and only the packing screen has the dialog. */
function Form() {
  const { step } = useSearch({ strict: false }) as { step?: string }
  return step === 'sizes' ? <p>Which sizes do you sell?</p> : <Packing />
}

function Packing() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Set for the brand
      </button>
      <BrandManufacturerDialog open={open} onClose={() => setOpen(false)} onReturnFocus={() => screen.queryByText('Set for the brand')?.focus()} />
    </>
  )
}

const palette = vi.fn()
const onKey = (e: KeyboardEvent) => e.key === 'k' && e.metaKey && palette()

async function start({ screenBefore = false } = {}) {
  const root = createRootRoute({ component: Outlet })
  const page = (path: string, component: () => React.ReactNode) => createRoute({ getParentRoute: () => root, path, component })
  const router = createRouter({ routeTree: root.addChildren([page('/add', () => <p>Add products</p>), page('/add/guided', Form)]), history: createBrowserHistory() })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByText('Add products')
  if (screenBefore) {
    await act(() => router.navigate({ to: '/add/guided', search: { step: 'sizes' } } as never))
    await screen.findByText('Which sizes do you sell?')
  }
  await act(() => router.navigate({ to: '/add/guided', search: { step: 'pack' } } as never))
  await userEvent.click(await screen.findByText('Set for the brand'))
  const box = screen.getByRole('dialog', { name: 'Brand manufacturer' })
  // The saved values are in the fields once the brand has loaded: close and open to start from them.
  await waitFor(() => expect(get).toHaveBeenCalled())
  await userEvent.click(within(box).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await userEvent.click(screen.getByText('Set for the brand'))
  return router
}
const field = (name: string) => within(screen.getByRole('dialog', { name: 'Brand manufacturer' })).getByRole<HTMLInputElement>('textbox', { name })
const question = () => screen.findByRole('alertdialog', { name: 'Discard what you typed?' })
const gone = () => waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
/** The browser's own Back, and the time the router needs to answer it. */
const back = () =>
  act(async () => {
    window.history.back()
    await new Promise((resolve) => setTimeout(resolve, 60))
  })

beforeEach(() => {
  window.history.pushState(null, '', '/add')
  palette.mockClear()
  window.addEventListener('keydown', onKey)
  get.mockReset().mockImplementation(() => Promise.resolve(reply('"v1"')))
  patch.mockReset().mockImplementation(() => Promise.resolve(reply('"v2"')))
  window.scrollTo = () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  window.removeEventListener('keydown', onKey)
})

it.each(['Escape', 'Close', 'Back'])('%s, then Keep editing: typing goes on in the same field', async (way) => {
  await start()
  await userEvent.type(field('City'), ' West')
  if (way === 'Escape') await userEvent.keyboard('{Escape}')
  else if (way === 'Close') await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  else await back()
  await userEvent.click(within(await question()).getByRole('button', { name: 'Keep editing' }))
  await gone()
  await waitFor(() => expect(document.activeElement).toBe(field('City')))
  await userEvent.keyboard('X')
  expect(field('City').value).toBe('Surat WestX')
})

it('Discard gives the keyboard back to the form, not to a field that is gone', async () => {
  await start()
  await userEvent.type(field('City'), ' West')
  await userEvent.keyboard('{Escape}')
  await userEvent.click(within(await question()).getByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Set for the brand')))
})

it('Back while it is being saved asks nothing, and the address stays the form’s', async () => {
  await start()
  await userEvent.type(field('City'), ' West')
  let finish: () => void = () => {}
  patch.mockImplementation(() => new Promise((resolve) => (finish = () => resolve(reply('"v2"')))))
  await userEvent.click(screen.getByTestId('manufacturer-save'))
  await back()
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(window.location.pathname).toBe('/add/guided')
  await act(async () => finish())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(window.location.pathname).toBe('/add/guided')
  // The next Back is a normal one.
  await back()
  expect(window.location.pathname).toBe('/add')
  expect(await screen.findByText('Add products')).toBeTruthy()
})

it('Back to the screen before asks too, though only the step in the address differs; Discard goes there', async () => {
  await start({ screenBefore: true })
  await userEvent.type(field('City'), ' West')
  await back()
  await userEvent.click(within(await question()).getByRole('button', { name: 'Keep editing' }))
  await gone()
  expect(field('City').value).toBe('Surat West')
  expect(window.location.search).toBe('?step=pack')
  await back()
  await userEvent.click(within(await question()).getByRole('button', { name: 'Discard' }))
  expect(await screen.findByText('Which sizes do you sell?')).toBeTruthy()
  expect(window.location.search).toBe('?step=sizes')
  expect(patch).not.toHaveBeenCalled()
})

it('Back to the screen before waits while it is being saved', async () => {
  await start({ screenBefore: true })
  await userEvent.type(field('City'), ' West')
  let finish: () => void = () => {}
  patch.mockImplementation(() => new Promise((resolve) => (finish = () => resolve(reply('"v2"')))))
  await userEvent.click(screen.getByTestId('manufacturer-save'))
  await back()
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(window.location.search).toBe('?step=pack')
  await act(async () => finish())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(window.location.search).toBe('?step=pack')
})

it('the ⌘K shortcut waits while typed text is not saved: a brand switch there would drop it', async () => {
  await start()
  const press = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'k', metaKey: true })
  press()
  expect(palette).toHaveBeenCalledTimes(1)
  await userEvent.type(field('City'), ' West')
  press()
  fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
  expect(palette).toHaveBeenCalledTimes(1)
  await userEvent.click(screen.getByTestId('manufacturer-save'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  press()
  expect(palette).toHaveBeenCalledTimes(2)
})
