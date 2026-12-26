import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { columnHelper, DataTable, selectionColumn, type DataTableProps } from './data-table'

interface Row {
  id: string
  sku: string
}
const col = columnHelper<Row>()
const columns = col.columns([selectionColumn<Row>(), col.accessor('sku', { header: 'SKU' })])
const rows: Row[] = [
  { id: 'a', sku: 'KURTA-001' },
  { id: 'b', sku: 'KURTA-002' },
]

afterEach(cleanup)

describe('DataTable', () => {
  it('renders rows, selection and Load more', () => {
    const onLoadMore = vi.fn()
    const onSel = vi.fn()
    render(
      <DataTable
        label="Products"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        enableRowSelection
        rowSelection={{}}
        onRowSelectionChange={onSel}
        hasMore
        onLoadMore={onLoadMore}
      />,
    )
    expect(screen.getByText('KURTA-001')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select row' })[1]!)
    expect(onSel).toHaveBeenCalledWith({ b: true })
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(onLoadMore).toHaveBeenCalled()
  })

  it('has a Select all above the cards, for every loaded row, only where rows can be selected', () => {
    const onSel = vi.fn()
    const table = (over: Partial<DataTableProps<Row>>) => (
      <DataTable
        label="Products"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        enableRowSelection
        rowSelection={{}}
        onRowSelectionChange={onSel}
        cardBreakpoint="xl"
        renderCard={(r) => <p>{r.sku}</p>}
        {...over}
      />
    )
    const all = () => screen.queryByRole('checkbox', { name: 'Select all' })
    const { rerender } = render(table({}))
    // It shows with the cards and goes with them; the table has its own in the header.
    expect(all()!.closest('.xl\\:hidden')).toBeTruthy()
    expect(all()!.closest('[role=list]')).toBeNull()
    fireEvent.click(all()!)
    expect(onSel).toHaveBeenLastCalledWith({ a: true, b: true })
    rerender(table({ rowSelection: { a: true } }))
    expect(all()!.getAttribute('aria-checked')).toBe('mixed')
    rerender(table({ rowSelection: { a: true, b: true } }))
    expect(all()!.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(all()!)
    expect(onSel).toHaveBeenLastCalledWith({})
    // While an action runs no row can be picked: it stays in place, off.
    rerender(table({ enableRowSelection: false }))
    expect((all() as HTMLButtonElement).disabled).toBe(true)
    rerender(table({ data: [] }))
    expect(all()).toBeNull()
    // A role that cannot act has no tick column, and no cards means the header's tick is enough.
    rerender(table({ columns: columns.slice(1) }))
    expect(all()).toBeNull()
    rerender(table({ renderCard: undefined }))
    expect(all()).toBeNull()
  })

  it('shows the empty state', () => {
    render(<DataTable label="x" columns={columns} data={[]} getRowId={(r) => r.id} empty={<p>No products yet</p>} />)
    expect(screen.getByText('No products yet')).toBeTruthy()
  })

  it('shows the error with its reference', () => {
    const error = new ApiError({ type: 'INTERNAL_ERROR', status: 500, message: 'x', correlationId: 'req-42' })
    render(<DataTable label="x" columns={columns} data={[]} getRowId={(r) => r.id} error={error} onRetry={() => {}} />)
    expect(screen.getByText('req-42')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})
