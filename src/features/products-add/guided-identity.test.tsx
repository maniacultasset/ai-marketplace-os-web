import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth')>()),
  useSession: () => ({ tenantId: 't1', userId: 'u1' }),
  useMe: () => ({ data: undefined }),
}))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => (perm: string) => perm !== 'listing:generate' || mayWrite }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => aiPaused }))
let mayWrite = true
let aiPaused = false
let suggestOn = false
let lampsOn = false
vi.mock('@/features/assist/flags', async (orig) => ({
  ...(await orig<object>()),
  useCategorySuggestEnabled: () => suggestOn,
  useLampsEnabled: () => ({ enabled: lampsOn, pending: false }),
}))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { GET: () => new Promise(() => {}), POST: () => new Promise(() => {}) },
}))

const { GuidedForm } = await import('./guided-form')

function setup(listOn: ('amazon' | 'flipkart')[], pending = false, photosFirst = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <GuidedForm listOn={listOn} listOnPending={pending} photosFirst={photosFirst} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const labelOf = (id: string) => document.querySelector(`label[for="${id}"]`)!

beforeEach(() => {
  localStorage.clear()
  navigate.mockClear()
  mayWrite = true
  aiPaused = false
  suggestOn = false
  lampsOn = false
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

describe('Guided form identity: required marks and the barcode', () => {
  it('marks the product name and SKU as needed to save from the first visit, and the style number stays optional', () => {
    setup([])
    expect(labelOf('g-title').querySelector('[data-slot="field-required"]')?.textContent).toBe('Needed to save')
    expect(labelOf('g-sku').querySelector('[data-slot="field-required"]')?.textContent).toBe('Needed to save')
    expect(labelOf('g-style_number').querySelector('[data-slot="field-required"]')).toBeNull()
    // The accessible name stays the label; the mark is read in the description.
    expect(screen.getByRole('textbox', { name: 'SKU' }).getAttribute('aria-describedby')).toBe('g-sku-hint')
    expect(document.getElementById('g-sku-hint')!.textContent).toMatch(/^Needed to save\./)
  })

  it('keeps the calm first visit: leaving the empty name never turns it red', async () => {
    setup([])
    const name = screen.getByRole('textbox', { name: 'Product name' })
    await userEvent.click(name)
    await userEvent.tab()
    expect(name.getAttribute('aria-invalid')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says "Needed for Amazon" on the barcode when Amazon is chosen, with the formats, before any save', () => {
    setup(['amazon'])
    const label = labelOf('g-barcode-value')
    expect(label.querySelector('[data-slot="field-required"]')?.textContent).toBe('Needed for Amazon')
    expect(screen.getByTestId('g-barcode-field').closest('div[data-needs-input]')).toBeNull()
    expect(screen.getByText(/GTIN-8, 12, 13 or 14: an EAN, UPC or GTIN from the pack\. Amazon needs one to create the listing\./)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('has no Amazon mark or Amazon wording when only Flipkart is chosen', async () => {
    setup(['flipkart'])
    expect(labelOf('g-barcode-value').querySelector('[data-slot="field-required"]')).toBeNull()
    expect(document.getElementById('g-barcode-value-hint')!.textContent).not.toMatch(/Amazon/)
    await userEvent.click(screen.getByRole('radio', { name: 'No barcode' }))
    expect(document.getElementById('g-barcode-choice-hint')!.textContent).toContain('Saved without a barcode.')
    expect(screen.getByTestId('g-barcode-field').textContent).not.toMatch(/Amazon/)
  })

  it('"No barcode" asks whether Amazon granted a GTIN exemption, and never assumes it (Chrome pass B5)', async () => {
    setup(['amazon'])
    expect(screen.getByRole('radiogroup', { name: 'Barcode' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Has a barcode' })).toHaveProperty('checked', true)
    await userEvent.click(screen.getByRole('radio', { name: 'No barcode' }))
    expect(document.getElementById('g-barcode-value')).toBeNull()
    expect(screen.getByRole('radiogroup', { name: 'Has Amazon granted your brand a GTIN exemption?' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Yes, it is approved' })).toHaveProperty('checked', false)
    expect(screen.getByText(/Amazon will not create the listing without a barcode or an approved exemption/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /How to get a GTIN exemption/ })).toBeTruthy()
  })
})

describe('Guided form: no warning before the seller types', () => {
  const card = () => screen.getByTestId('still-needed')
  const open = (name: RegExp) => userEvent.click(screen.getByRole('button', { name }))

  it('says calmly what a listing will also need, counted from the list it shows', () => {
    setup(['amazon'])
    const listed = 'Barcode, Front photo, MRP, Package size, Package weight'
    expect(card().textContent).toBe(`To list on Amazon, Kuinn will also need 5 things${listed}You can save without them and add them later. Your category can add more.`)
    expect(card().outerHTML).not.toMatch(/attention|warn|danger/)
    // The section counts add up to the same number.
    const counts = [...document.querySelectorAll('nav li')].map((li) => Number(/(\d+) still needed/.exec(li.textContent!)?.[1] ?? 0))
    expect(counts.reduce((a, b) => a + b, 0)).toBe(5)
  })

  it('names no marketplace on facts none asks for: the star stays, the mark does not', async () => {
    setup(['amazon', 'flipkart'])
    await open(/^Care and legal/)
    for (const [id, name] of [['g-attr-wash_care', /^Wash care/], ['g-attr-iron_care', /^Iron care/]] as const) {
      expect(screen.getByRole('textbox', { name }).id).toBe(id)
      expect(labelOf(id).textContent).toMatch(/only you can give this/)
      expect(labelOf(id).querySelector('[data-slot="field-required"]')).toBeNull()
    }
    expect(screen.getByText('Kuinn never fills in the fields with a star. Only you can give them.')).toBeTruthy()
    // Before a category is chosen nobody is known to ask for the fabric type or composition.
    await open(/^Fabric and colour/)
    expect(screen.getByTestId('guided-fields').textContent).not.toMatch(/Needed for/)
    expect(card().textContent).not.toMatch(/Wash care|Iron care|Fabric/)
  })

  it('names both marketplaces, or none, from what is ticked', () => {
    setup(['amazon', 'flipkart'])
    expect(card().textContent).toMatch(/^To list on Amazon and Flipkart, Kuinn will also need \d+ things/)
    expect(screen.getByTestId('needs-summary').textContent).toContain('Package sizeAmazon')
    cleanup()
    setup([])
    expect(card().textContent).toMatch(/^To list this product, Kuinn will also need 2 things/)
  })

  it('uses two marks only, and draws no blank field as a problem', async () => {
    setup(['amazon'])
    for (const section of [/^Identity/, /^Category/, /^Fabric and colour/, /^Size chart/, /^Photos/, /^Price/, /^Tax and shipping/, /^Care and legal/]) {
      await open(section)
      const form = screen.getByTestId('guided-fields')
      const marks = [...form.querySelectorAll('[data-slot="field-required"], [data-testid="photo-slot-needed"]')].map((m) => m.textContent)
      for (const m of marks) expect(['Needed to save', 'Needed for Amazon']).toContain(m)
      expect(form.querySelector('[data-needs-input]')).toBeNull()
      expect(form.textContent).not.toMatch(/\bRequired\b|critical|needs this/i)
    }
  })

  it('keeps the star, and says to a screen reader who needs the field', async () => {
    setup(['amazon'])
    await open(/^Price/)
    const mrp = screen.getByRole('textbox', { name: /^MRP\s*\(only you can give this\)$/ })
    expect(document.getElementById(mrp.getAttribute('aria-describedby')!)!.textContent).toMatch(/^Needed for Amazon\./)
    await userEvent.type(mrp, '999')
    expect(labelOf('g-mrp').querySelector('[data-slot="field-required"]')).toBeNull()
  })
})

describe('Guided form: the default marketplaces', () => {
  it('waits for them before it can save, so a product is never saved without its draft', () => {
    setup([], true)
    const send = screen.getByTestId('guided-send') as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(send.textContent).toBe('Save and write listing')
    expect(screen.getByText('Loading marketplaces…')).toBeTruthy()
    expect(screen.queryByText(/No marketplace chosen/)).toBeNull()
    cleanup()
    setup(['amazon'])
    expect((screen.getByTestId('guided-send') as HTMLButtonElement).disabled).toBe(false)
  })

  it('says what the send button does, and names it to a screen reader', () => {
    setup(['amazon'])
    const send = screen.getByTestId('guided-send')
    expect(screen.getByTestId('guided-send-note').textContent).toBe('Saves the product and writes the listing. Nothing goes to Amazon until you approve.')
    expect(send.getAttribute('aria-describedby')).toBe('guided-send-note')
    cleanup()
    setup(['amazon', 'flipkart'])
    expect(screen.getByTestId('guided-send').textContent).toBe('Save and write listings')
    expect(screen.getByTestId('guided-send-note').textContent).toBe('Saves the product and writes the listings. Nothing goes to a marketplace until you approve.')
  })

  it.each([
    ['no marketplace is ticked', () => setup([])],
    ['AI is paused', () => ((aiPaused = true), setup(['amazon']))],
    ['the role may not ask for a listing', () => ((mayWrite = false), setup(['amazon']))],
  ])('promises no listing when %s', (_when, open) => {
    open()
    expect(screen.getByTestId('guided-send').textContent).toBe('Save product')
    expect(screen.queryByTestId('guided-send-note')).toBeNull()
  })
})

describe('Guided form: "Photos and basics" (start=photos)', () => {
  const heading = () => screen.getByRole('heading', { level: 2, name: /^(Photos|Identity|Category|Size chart|Price)$/ }).textContent

  it('opens on the photos, then asks for the name and SKU, and never comes back to the photos', async () => {
    setup(['amazon'], false, true)
    expect(heading()).toBe('Photos')
    expect(screen.getByText('Section 1 of 9')).toBeTruthy()
    expect(screen.getByText('Add the front photo, then the name and SKU. Kuinn reads what it can from the photo and you confirm.')).toBeTruthy()
    const next = () => screen.getByTestId('guided-step')
    expect(next().textContent).toBe('Next: Name and SKU')
    await userEvent.click(next())
    expect(heading()).toBe('Identity')
    expect(next().textContent).toBe('Next: Category')
    await userEvent.click(screen.getByRole('button', { name: /^Size chart/ }))
    expect(next().textContent).toBe('Next: Price')
  })

  it('Back from the photos returns to the Add page, and from the name to the photos', async () => {
    setup(['amazon'], false, true)
    await userEvent.click(screen.getByTestId('guided-step'))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(heading()).toBe('Photos')
    expect(navigate).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(navigate).toHaveBeenCalledWith({ to: '/add' })
  })

  it('the plain form keeps its order and its line', () => {
    setup(['amazon'])
    expect(heading()).toBe('Identity')
    expect(screen.getByText('Fill in what you know. Only the name, SKU and category are needed to save.')).toBeTruthy()
  })
})
