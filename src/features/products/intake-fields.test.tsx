import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { CompositionEditor, MoneyField, PickOrOtherField, SizeChartEditor } from './intake-fields'
import { sizeProfileFor, type SizeProfile } from './size-profile'
import { emptySizeChart, fromReadChart, type FibreRow, type SizeChartDraft } from './intake-model'

afterEach(cleanup)

function Composition({ initial }: { initial: FibreRow[] }) {
  const [rows, setRows] = useState(initial)
  return <CompositionEditor id="c" rows={rows} onChange={setRows} errors={{}} />
}

function Chart({ initial = emptySizeChart(), seen, profile }: { initial?: SizeChartDraft; seen?: (v: SizeChartDraft) => void; profile?: SizeProfile }) {
  const [v, setV] = useState<SizeChartDraft>(initial)
  return (
    <SizeChartEditor
      id="s"
      profile={profile}
      value={v}
      onChange={(next) => {
        seen?.(next)
        setV(next)
      }}
      errors={{}}
    />
  )
}

function Pick({ options, initial }: { options: readonly string[]; initial: string }) {
  const [v, setV] = useState(initial)
  return <PickOrOtherField id="p" label="Colour" options={options} value={v} onChange={setV} />
}

const READ_ROWS = [{ size: 'M', chest: 102 }]

describe('intake editors', () => {
  it('Other stays open while the seller types, also when it opened by itself after a category change', () => {
    const { rerender } = render(<Pick options={['Teal', 'Gold']} initial="Teal" />)
    expect(document.getElementById('p-other')).toBeNull()
    rerender(<Pick options={['Red', 'Gold']} initial="Teal" />)
    const typed = document.getElementById('p-other') as HTMLInputElement
    expect(typed.value).toBe('Teal')
    // Letter by letter: "Gold" is in the list, "Golden" is not.
    for (const text of ['', 'Gol', 'Gold', 'Golden']) {
      fireEvent.change(typed, { target: { value: text } })
      expect(document.getElementById('p-other')).toBe(typed)
      expect(typed.value).toBe(text)
    }
  })

  it('composition shows the live total and pre-fills the rest on add', () => {
    render(<Composition initial={[{ fibre: 'Cotton', percent: '60' }]} />)
    expect(screen.getByText('60% of 100%')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Add fibre/ }))
    expect((screen.getByLabelText('Percent of fibre 2') as HTMLInputElement).value).toBe('40')
    expect(screen.getByText('100% of 100%')).toBeTruthy()
    // Focus moves to the new row's fibre, ready to type.
    expect(document.activeElement).toBe(screen.getByLabelText('Fibre 2'))
  })

  it('composition suggests fibres under the box, and "Add fibre" does not open the list', () => {
    render(<Composition initial={[{ fibre: '', percent: '' }]} />)
    const fibre = screen.getByLabelText('Fibre 1') as HTMLInputElement
    fireEvent.click(fibre)
    fireEvent.click(screen.getByRole('option', { name: 'Viscose' }))
    expect(fibre.value).toBe('Viscose')
    fireEvent.click(screen.getByRole('button', { name: /Add fibre/ }))
    expect(document.activeElement).toBe(screen.getByLabelText('Fibre 2'))
    expect(screen.queryByRole('option')).toBeNull()
  })

  it('composition never shows a number the seller did not type (KTEST-E2E-01: "100" placeholder read as filled)', () => {
    render(<Composition initial={[{ fibre: 'Cotton', percent: '' }]} />)
    const pct = screen.getByLabelText('Percent of fibre 1') as HTMLInputElement
    expect(pct.value).toBe('')
    expect(pct.placeholder).toBe('')
    expect(screen.getByText('0% of 100%')).toBeTruthy()
    fireEvent.change(pct, { target: { value: '100' } })
    expect(screen.getByText('100% of 100%')).toBeTruthy()
  })

  it('size chart adds a common size once', () => {
    render(<Chart />)
    expect(screen.getByText(/No sizes yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'M' }))
    expect((screen.getByLabelText('Size 1') as HTMLInputElement).value).toBe('M')
    expect((screen.getByRole('button', { name: 'M' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByLabelText('Chest, size M')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Sleeve/ }))
    expect(screen.getByLabelText('Sleeve, size M')).toBeTruthy()
  })

  it('size chart follows the category profile: waist sizes and waist-first columns for jeans', () => {
    const { rerender } = render(<Chart profile={sizeProfileFor('tshirts')} />)
    fireEvent.click(screen.getByRole('button', { name: 'M' }))
    fireEvent.change(screen.getByLabelText('Chest, size M'), { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: /Sleeve/ }))
    rerender(<Chart profile={sizeProfileFor('jeans')} />)
    expect(screen.getByRole('button', { name: '32' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '44' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'XS' })).toBeNull()
    expect(screen.getByLabelText('Inseam, size M')).toBeTruthy()
    // The filled chest stays; the empty sleeve the seller added is dropped.
    expect(screen.getByLabelText('Chest, size M')).toBeTruthy()
    expect(screen.queryByLabelText('Sleeve, size M')).toBeNull()
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(heads.slice(1, 6)).toEqual(['Waist', 'Hip', 'Inseam', 'Length', 'Chest'])
  })

  it('a read with no unit it could check selects none and asks the seller to choose', () => {
    let last: SizeChartDraft | undefined
    render(<Chart initial={fromReadChart({ unit: 'unknown', basis: 'garment', rows: READ_ROWS }, null)} seen={(v) => (last = v)} />)
    const group = screen.getByRole('radiogroup', { name: 'Unit, required' })
    expect(group.querySelectorAll('[aria-checked="true"]')).toHaveLength(0)
    expect(screen.getByTestId('size-chart-unit-note').textContent).toMatch(/Choose the unit printed on your size chart/)
    expect(screen.queryByTestId('size-chart-unit-confirm')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'cm' }))
    expect(last).toMatchObject({ unit: 'cm', unitCheck: null })
    expect(screen.queryByTestId('size-chart-unit-note')).toBeNull()
  })

  it('a read unit is pre-selected next to its printed line until the seller confirms it', () => {
    let last: SizeChartDraft | undefined
    render(<Chart initial={fromReadChart({ unit: 'in', basis: 'garment', rows: READ_ROWS }, 'Body measurements in inches')} seen={(v) => (last = v)} />)
    expect(screen.getByRole('radio', { name: 'Inches' }).getAttribute('aria-checked')).toBe('true')
    const note = screen.getByTestId('size-chart-unit-note').textContent ?? ''
    expect(note).toContain('Read from:')
    expect(note).toContain('Body measurements in inches')
    expect(note).not.toMatch(/\u2014/)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm inches' }))
    expect(last).toMatchObject({ unit: 'in', unitCheck: null })
    expect(screen.queryByTestId('size-chart-unit-note')).toBeNull()
  })

  it('choosing the other unit on a read also settles it', () => {
    let last: SizeChartDraft | undefined
    render(<Chart initial={fromReadChart({ unit: 'cm', basis: 'garment', rows: READ_ROWS }, 'Size chart (cm)')} seen={(v) => (last = v)} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Inches' }))
    expect(last).toMatchObject({ unit: 'in', unitCheck: null })
  })

  it('money field shows the rupee sign and a decimal keyboard', () => {
    render(<MoneyField id="m" label="MRP" value="" onChange={() => {}} />)
    const input = screen.getByLabelText('MRP') as HTMLInputElement
    expect(input.inputMode).toBe('decimal')
    expect(screen.getByText('₹')).toBeTruthy()
  })
})
