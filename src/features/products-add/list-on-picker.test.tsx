import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { comingSoon, comingSoonReason, DRAFTS_BEFORE_CONNECT, draftClosedReason, draftOpen, openForDrafts } from '@/features/marketplaces/meta'
import { firstListable } from './catalog-model'
import { ListOnPicker } from './list-on'

afterEach(cleanup)

const picker = (connected: ('amazon' | 'flipkart')[] | null, value: ('amazon' | 'flipkart')[] = []) =>
  render(
    <TooltipProvider>
      <ListOnPicker value={value} onChange={vi.fn()} connected={connected} />
    </TooltipProvider>,
  )

describe('draftOpen', () => {
  it('Amazon drafts can start before connecting; Flipkart only once it is connected', () => {
    expect(DRAFTS_BEFORE_CONNECT).toEqual({ amazon: true, flipkart: false, myntra: false, meesho: false, nykaa: false })
    expect(draftOpen('amazon', [])).toBe(true)
    expect(draftOpen('flipkart', [])).toBe(false)
    expect(draftOpen('flipkart', null)).toBe(false)
    expect(draftOpen('flipkart', ['flipkart'])).toBe(true)
    expect(draftClosedReason('flipkart')).toBe('Connecting Flipkart is coming soon. Flipkart listings open once it is connected.')
  })
  it('Flipkart reads Coming soon until the brand has it connected; Amazon never does', () => {
    expect(comingSoon('flipkart', [])).toBe(true)
    expect(comingSoon('flipkart', null)).toBe(true)
    expect(comingSoon('flipkart', ['flipkart'])).toBe(false)
    expect(comingSoon('amazon', [])).toBe(false)
    expect(comingSoonReason('flipkart')).toBe('Sending to Flipkart is coming soon. Kuinn lists on Amazon for now.')
  })
})

describe('ListOnPicker', () => {
  it('W3C-42: shows a publish note as a calm line and keeps the choice open', () => {
    render(
      <TooltipProvider>
        <ListOnPicker value={['amazon']} onChange={vi.fn()} connected={['amazon']} notes={{ amazon: 'Draft and score only on Amazon for now' }} />
      </TooltipProvider>,
    )
    expect(screen.getByTestId('list-on-note-amazon').textContent).toBe('Draft and score only on Amazon for now')
    expect(screen.getByRole('checkbox', { name: 'Amazon' }).hasAttribute('disabled')).toBe(false)
  })

  it('W3C-42: shows no note list when there is nothing to say', () => {
    render(
      <TooltipProvider>
        <ListOnPicker value={['amazon']} onChange={vi.fn()} connected={['amazon']} notes={{}} />
      </TooltipProvider>,
    )
    expect(screen.queryByTestId('list-on-notes')).toBeNull()
  })

  it('shows Flipkart as Coming soon, not choosable, while it is not connected', () => {
    picker(['amazon'])
    expect(screen.getByRole('checkbox', { name: 'Amazon' })).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /Flipkart/ })).toBeNull()
    const closed = screen.getByTestId('list-on-closed-flipkart')
    expect(closed.textContent).toContain('Coming soon')
    expect(closed.parentElement?.getAttribute('aria-disabled')).toBe('true')
  })

  it('is titled Sell on and shows the four roadmap marketplaces the same way, never choosable', () => {
    picker(['amazon'])
    expect(screen.getByRole('group', { name: 'Sell on' })).toBeTruthy()
    for (const [id, name] of [['myntra', 'Myntra'], ['ajio', 'AJIO'], ['meesho', 'Meesho'], ['nykaa', 'Nykaa']] as const) {
      const pill = screen.getByTestId(`list-on-roadmap-${id}`)
      expect(pill.textContent).toBe(`${name}On the roadmap`)
      expect(screen.queryByRole('checkbox', { name: new RegExp(name) })).toBeNull()
    }
  })

  it('lets a brand with Flipkart connected choose it', () => {
    picker(['amazon', 'flipkart'], ['flipkart'])
    expect(screen.getByRole('checkbox', { name: 'Flipkart' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByTestId('list-on-closed-flipkart')).toBeNull()
  })

  it('still offers Amazon before it is connected', () => {
    picker([])
    expect(screen.getByRole('checkbox', { name: 'Amazon (not connected)' })).toBeTruthy()
  })
})

describe('ListOnPicker: ticked before it is connected', () => {
  const line = 'You can add products before you connect Amazon. Sending needs a connection.'
  it('says why, only while the marketplace is ticked and not connected', () => {
    picker([], ['amazon'])
    expect(screen.getByTestId('list-on-connect-later-amazon').textContent).toBe(line)
    cleanup()
    picker([], [])
    expect(screen.queryByText(line)).toBeNull()
    cleanup()
    picker(['amazon'], ['amazon'])
    expect(screen.queryByText(line)).toBeNull()
  })

  it('says nothing about the connection when the accounts could not be read', () => {
    render(
      <TooltipProvider>
        <ListOnPicker value={['amazon']} onChange={vi.fn()} connected={[]} connectedUnknown />
      </TooltipProvider>,
    )
    expect(screen.getByRole('checkbox', { name: 'Amazon' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/not connected|You connect/)
  })

  it('names the roadmap marketplaces as the chips do, never "coming soon"', () => {
    picker(['amazon'], ['amazon'])
    for (const [id, name] of [['myntra', 'Myntra'], ['ajio', 'AJIO'], ['meesho', 'Meesho'], ['nykaa', 'Nykaa']] as const) {
      const chip = screen.getByTestId(`list-on-roadmap-${id}`).textContent
      expect(chip).toMatch(new RegExp(`${name}.*On the roadmap`))
      expect(chip).not.toMatch(/coming soon/i)
    }
    // The chips name them, so the line under them does not.
    expect(screen.getByText('Kuinn writes a listing for each marketplace you tick.')).toBeTruthy()
  })
})

describe('openForDrafts and firstListable', () => {
  it('drops Flipkart from a choice while it is not connected', () => {
    expect(openForDrafts(['amazon', 'flipkart'], ['amazon'])).toEqual(['amazon'])
    expect(openForDrafts(['flipkart'], null)).toEqual([])
    expect(openForDrafts(['flipkart'], ['flipkart'])).toEqual(['flipkart'])
  })
  it('the header "Write for" never offers Flipkart before it is connected', () => {
    expect(firstListable({}, [])).toBe('amazon')
    expect(firstListable({ amazon: {} }, [])).toBeNull()
    expect(firstListable({ amazon: {} }, ['flipkart'])).toBe('flipkart')
  })
})
