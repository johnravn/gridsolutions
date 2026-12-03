import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearOfferTimePeriodRefs } from './clearOfferTimePeriodRefs'

const mockFrom = vi.fn()

vi.mock('@shared/api/supabase', () => ({
  supabase: {
    from: (...args: Array<unknown>) => mockFrom(...args),
  },
}))

function updateChain(result: { error: unknown }) {
  const api: Record<string, unknown> = {}
  const self = () => api
  api.update = vi.fn(self)
  api.eq = vi.fn(async () => result)
  return api
}

describe('clearOfferTimePeriodRefs', () => {
  beforeEach(() => {
    mockFrom.mockReset()
  })

  it('requires a timePeriodId', async () => {
    await expect(clearOfferTimePeriodRefs('')).rejects.toThrow(/timePeriodId/)
  })

  it('nulls time_period_id on all three offer line tables', async () => {
    const chains = [
      updateChain({ error: null }),
      updateChain({ error: null }),
      updateChain({ error: null }),
    ]
    mockFrom
      .mockReturnValueOnce(chains[0])
      .mockReturnValueOnce(chains[1])
      .mockReturnValueOnce(chains[2])

    await clearOfferTimePeriodRefs('period-1')

    expect(mockFrom).toHaveBeenCalledWith('offer_equipment_items')
    expect(mockFrom).toHaveBeenCalledWith('offer_crew_items')
    expect(mockFrom).toHaveBeenCalledWith('offer_transport_items')

    for (const chain of chains) {
      expect(chain.update).toHaveBeenCalledWith({ time_period_id: null })
      expect(chain.eq).toHaveBeenCalledWith('time_period_id', 'period-1')
    }
  })

  it('throws the first update error', async () => {
    mockFrom
      .mockReturnValueOnce(updateChain({ error: { message: 'rls denied' } }))
      .mockReturnValueOnce(updateChain({ error: null }))
      .mockReturnValueOnce(updateChain({ error: null }))

    await expect(clearOfferTimePeriodRefs('period-1')).rejects.toMatchObject({
      message: 'rls denied',
    })
  })
})
