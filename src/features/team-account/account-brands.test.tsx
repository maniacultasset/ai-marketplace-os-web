/** Account, Brands: an owner can add another brand here, under the same rule as the brand switcher. */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Role = 'owner' | 'admin'
const s = vi.hoisted(() => ({
  me: null as null | { tenant_id: string; role: Role; memberships: { tenant_id: string; tenant_name: string; role: Role }[] },
  enabled: true,
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), Link: () => null }))
vi.mock('@/lib/auth', () => ({ useMe: () => ({ data: s.me }), switchTenant: vi.fn(), logout: vi.fn(), tenantName: () => '' }))
vi.mock('@/features/brand/api', () => ({ useBrandProfile: () => ({ data: { data: { capabilities: { tenant_create_enabled: s.enabled } } } }) }))
vi.mock('@/features/brand/add-brand-dialog', () => ({ AddBrandDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="add-brand-dialog" /> : null) }))

const { BrandsCard } = await import('./account-view')

const brand = (tenant_id: string, tenant_name: string, role: Role) => ({ tenant_id, tenant_name, role })
const OLD = 'You belong to one brand. Brands you are added to later appear here.'

beforeEach(() => {
  s.enabled = true
  s.me = { tenant_id: 'a', role: 'owner', memberships: [brand('a', 'Kalakar', 'owner')] }
})
afterEach(cleanup)

describe('Account, Brands', () => {
  it('lets an owner with one brand add another', async () => {
    render(<BrandsCard />)
    expect(screen.getByText('You have one brand. You can add more and switch between them with this login.')).toBeTruthy()
    expect(screen.queryByText(OLD)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Add another brand' }))
    expect(screen.getByTestId('add-brand-dialog')).toBeTruthy()
  })

  it('offers nothing to add while adding is off, or to someone who is not the owner', () => {
    s.enabled = false
    render(<BrandsCard />)
    expect(screen.queryByTestId('account-add-brand')).toBeNull()
    expect(screen.getByText(OLD)).toBeTruthy()
    cleanup()
    s.enabled = true
    s.me = { tenant_id: 'a', role: 'admin', memberships: [brand('a', 'Kalakar', 'admin')] }
    render(<BrandsCard />)
    expect(screen.queryByTestId('account-add-brand')).toBeNull()
    expect(screen.getByText(OLD)).toBeTruthy()
  })
})
