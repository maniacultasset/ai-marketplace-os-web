import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const query = { data: { data: { default_manufacturer: null, updated_at: null } as Record<string, unknown>, etag: '"v1"' }, isPending: false, error: null, refetch: vi.fn() }
vi.mock('@/features/products/api', () => ({
  useBrandManufacturer: () => query,
  useSaveBrandManufacturer: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))

const { BrandParties } = await import('./compliance')

afterEach(() => {
  cleanup()
  delete query.data.data.default_importer
})

const OTHERS = 'Other companies on the label (if different, or for imported goods)'

describe('Settings > Legal details brand parties', () => {
  it('shows the manufacturer, and the marketer, packer and importer cards one click away, each editable', () => {
    render(<BrandParties />)
    expect(screen.getByTestId('brand-manufacturer-card')).toBeTruthy()
    expect(screen.queryByTestId('brand-marketer-card')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: OTHERS }))
    for (const role of ['manufacturer', 'marketer', 'packer', 'importer']) {
      expect(screen.getByTestId(`brand-${role}-card`)).toBeTruthy()
      expect(screen.getByTestId(`${role}-edit`)).toBeTruthy()
    }
    expect(screen.getByTestId('packer-edit').textContent).toBe('Add packer')
  })

  it('opens by itself when one of them is saved', () => {
    query.data.data.default_importer = { legal_name: 'Import Co', address_line1: '1 Dock Road', city: 'Mumbai', state: 'Maharashtra', pincode: '400001' }
    render(<BrandParties />)
    expect(screen.getByRole('button', { name: OTHERS }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('brand-importer-card').textContent).toContain('Import Co')
  })

  it('stays open while one of them is being edited', () => {
    render(<BrandParties />)
    const line = screen.getByRole('button', { name: OTHERS })
    fireEvent.click(line)
    fireEvent.click(screen.getByTestId('packer-edit'))
    fireEvent.click(line)
    expect(screen.getByTestId('packer-save')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(line)
    expect(screen.queryByTestId('brand-packer-card')).toBeNull()
  })
})
