import { createBrowserHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PhotosLeaveGuard } from './photos-leave-guard'

beforeAll(() => {
  window.scrollTo = () => {}
})
afterEach(cleanup)

/** The real router, so this proves what counts as leaving, not a stand-in for it. */
async function setup(atRisk: () => boolean) {
  window.history.pushState({}, '', '/add')
  const root = createRootRoute({ component: Outlet })
  const page = (path: string, text: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => <><p>{text}</p>{path === '/add/guided' ? <PhotosLeaveGuard atRisk={atRisk} /> : null}</> })
  const router = createRouter({
    routeTree: root.addChildren([page('/add/guided', 'The form'), page('/add', 'The start'), page('/login', 'Sign in')]),
    // The browser's own history: only it asks on Back and on closing the tab.
    history: createBrowserHistory(),
  })
  render(<RouterProvider router={router as never} />)
  await screen.findByText('The start')
  await act(async () => void router.navigate({ to: '/add/guided', search: { start: 'photos' } } as never))
  await screen.findByText('The form')
  const go = (to: string, search: object = {}) => act(async () => void router.navigate({ to, search } as never))
  return { router, go }
}
const question = () => screen.queryByRole('alertdialog', { name: 'Leave without your photos?' })

describe('leaving with photos chosen', () => {
  it('asks once, and Stay keeps the page', async () => {
    const { go, router } = await setup(() => true)
    await go('/add')
    expect(await screen.findByRole('alertdialog', { name: 'Leave without your photos?' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Stay' }))
    await waitFor(() => expect(question()).toBeNull())
    expect(router.state.location.pathname).toBe('/add/guided')
    await go('/add')
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('The start')).toBeTruthy()
  })

  it('the browser’s Back button asks too', async () => {
    const { router } = await setup(() => true)
    await act(async () => router.history.back())
    expect(await screen.findByRole('alertdialog', { name: 'Leave without your photos?' })).toBeTruthy()
    expect(screen.getByText('The form')).toBeTruthy()
  })

  it('the next screen of the same page is not leaving, forward or back', async () => {
    const { go, router } = await setup(() => true)
    await go('/add/guided', { start: 'photos', step: 'price' })
    expect(router.state.location.search).toEqual({ start: 'photos', step: 'price' })
    await act(async () => router.history.back())
    await waitFor(() => expect(router.state.location.search).toEqual({ start: 'photos' }))
    expect(question()).toBeNull()
  })

  it('asks nothing with no photos, or when the session ended', async () => {
    let photos = false
    const first = await setup(() => photos)
    await first.go('/add')
    expect(await screen.findByText('The start')).toBeTruthy()
    cleanup()
    photos = true
    const second = await setup(() => photos)
    await second.go('/login')
    expect(await screen.findByText('Sign in')).toBeTruthy()
  })

  it('closing the tab asks only while photos would be lost', async () => {
    let photos = true
    await setup(() => photos)
    const close = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(close()).toBe(true)
    photos = false
    expect(close()).toBe(false)
  })
})
