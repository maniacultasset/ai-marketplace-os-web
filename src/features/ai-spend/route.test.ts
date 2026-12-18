import { createMemoryHistory, createRouter } from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})

const { routeTree } = await import('@/routeTree.gen')
const { Route } = await import('@/routes/_app/ai-spend')

describe('/ai-spend route', () => {
  it('is in the generated route tree under the app shell', () => {
    const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/'] }), context: {} as never })
    expect(Object.keys(router.routesById)).toContain('/_app/ai-spend')
    expect(Object.keys(router.routesByPath)).toContain('/ai-spend')
  })
  it('keeps a known range and drops anything else', () => {
    const schema = Route.options.validateSearch as unknown as { parse: (s: Record<string, unknown>) => { range?: number } }
    const validate = (s: Record<string, unknown>) => schema.parse(s)
    expect(validate({ range: '31' }).range).toBe(31)
    expect(validate({ range: 7 }).range).toBe(7)
    expect(validate({ range: '90' }).range).toBeUndefined()
    expect(validate({ range: 'x' }).range).toBeUndefined()
    expect(validate({}).range).toBeUndefined()
  })
})
