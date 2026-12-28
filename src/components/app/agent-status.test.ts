import { describe, expect, it } from 'vitest'
import { agentLine } from './agent-status'

const work = { pending: false, failed: false, count: 0 }

describe('agentLine', () => {
  it('says how many listings are in progress', () => {
    expect(agentLine(work)).toBe('Idle')
    expect(agentLine({ ...work, count: 1 })).toBe('Working on 1 listing')
    expect(agentLine({ ...work, count: 4 })).toBe('Working on 4 listings')
  })
  it('claims no count while it loads or when the read failed', () => {
    expect(agentLine({ ...work, pending: true })).toBe('Checking…')
    expect(agentLine({ ...work, failed: true, count: 4 })).toBe('Status unavailable')
  })
})
