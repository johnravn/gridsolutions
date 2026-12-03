import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteVehicleBooking } from './deleteVehicleBooking'

const mockFrom = vi.fn()
const mockClearOfferTimePeriodRefs = vi.fn()

vi.mock('@shared/api/supabase', () => ({
  supabase: {
    from: (...args: Array<unknown>) => mockFrom(...args),
  },
}))

vi.mock('./clearOfferTimePeriodRefs', () => ({
  clearOfferTimePeriodRefs: (...args: Array<unknown>) =>
    mockClearOfferTimePeriodRefs(...args),
}))

type Result = { data?: unknown; error?: unknown }

function selectMaybeSingle(result: Result) {
  const api: Record<string, unknown> = {}
  const self = () => api
  api.select = vi.fn(self)
  api.eq = vi.fn(self)
  api.neq = vi.fn(self)
  api.maybeSingle = vi.fn(async () => result)
  api.single = vi.fn(async () => {
    throw new Error('bare .single() must not be used for booking fetch')
  })
  return api
}

function selectList(result: Result) {
  const api: Record<string, unknown> = {}
  const self = () => api
  api.select = vi.fn(self)
  api.eq = vi.fn(self)
  api.neq = vi.fn(async () => result)
  return api
}

function deleteEq(result: Result) {
  const api: Record<string, unknown> = {}
  const self = () => api
  api.delete = vi.fn(self)
  api.eq = vi.fn(async () => result)
  return api
}

describe('deleteVehicleBooking', () => {
  beforeEach(() => {
    mockFrom.mockReset()
    mockClearOfferTimePeriodRefs.mockReset()
    mockClearOfferTimePeriodRefs.mockResolvedValue(undefined)
  })

  it('requires bookingId', async () => {
    await expect(deleteVehicleBooking('')).rejects.toThrow(/bookingId/)
  })

  it('is idempotent when the booking row is already gone (maybeSingle)', async () => {
    mockFrom.mockReturnValueOnce(selectMaybeSingle({ data: null, error: null }))

    await expect(deleteVehicleBooking('booking-1')).resolves.toEqual({
      deletedTimePeriod: false,
    })
    expect(mockClearOfferTimePeriodRefs).not.toHaveBeenCalled()
  })

  it('treats PGRST116 / coerce errors as already-deleted', async () => {
    mockFrom.mockReturnValueOnce(
      selectMaybeSingle({
        data: null,
        error: {
          code: 'PGRST116',
          message: 'Cannot coerce the result to a single JSON object',
        },
      }),
    )

    await expect(deleteVehicleBooking('booking-1')).resolves.toEqual({
      deletedTimePeriod: false,
    })
  })

  it('deletes booking only when other vehicles still use the period', async () => {
    const fetch = selectMaybeSingle({
      data: { id: 'booking-1', time_period_id: 'period-1' },
      error: null,
    })
    const othersList = selectList({
      data: [{ id: 'booking-2' }],
      error: null,
    })
    const del = deleteEq({ error: null })

    mockFrom
      .mockReturnValueOnce(fetch)
      .mockReturnValueOnce(othersList)
      .mockReturnValueOnce(del)

    await expect(deleteVehicleBooking('booking-1')).resolves.toEqual({
      deletedTimePeriod: false,
    })

    expect(mockClearOfferTimePeriodRefs).not.toHaveBeenCalled()
    expect(del.delete).toHaveBeenCalled()
    expect(del.eq).toHaveBeenCalledWith('id', 'booking-1')
    expect(mockFrom).toHaveBeenCalledTimes(3)
  })

  it('clears offer refs then deletes booking and period when sole vehicle', async () => {
    const fetch = selectMaybeSingle({
      data: { id: 'booking-1', time_period_id: 'period-1' },
      error: null,
    })
    const othersList = selectList({ data: [], error: null })
    const delBooking = deleteEq({ error: null })
    const delPeriod = deleteEq({ error: null })

    mockFrom
      .mockReturnValueOnce(fetch)
      .mockReturnValueOnce(othersList)
      .mockReturnValueOnce(delBooking)
      .mockReturnValueOnce(delPeriod)

    const callOrder: string[] = []
    mockClearOfferTimePeriodRefs.mockImplementation(async () => {
      callOrder.push('clear')
    })
    delBooking.eq = vi.fn(async () => {
      callOrder.push('delete-booking')
      return { error: null }
    })
    delPeriod.eq = vi.fn(async () => {
      callOrder.push('delete-period')
      return { error: null }
    })

    await expect(deleteVehicleBooking('booking-1')).resolves.toEqual({
      deletedTimePeriod: true,
    })

    expect(mockClearOfferTimePeriodRefs).toHaveBeenCalledWith('period-1')
    expect(delPeriod.eq).toHaveBeenCalledWith('id', 'period-1')
    expect(callOrder).toEqual(['clear', 'delete-booking', 'delete-period'])
  })

  it('maps FK failures on period delete to a clear user-facing error', async () => {
    const fetch = selectMaybeSingle({
      data: { id: 'booking-1', time_period_id: 'period-1' },
      error: null,
    })
    const othersList = selectList({ data: [], error: null })
    const delBooking = deleteEq({ error: null })
    const delPeriod = deleteEq({
      error: {
        message:
          'update or delete on table "time_periods" violates foreign key constraint "offer_transport_items_time_period_id_fkey"',
      },
    })

    mockFrom
      .mockReturnValueOnce(fetch)
      .mockReturnValueOnce(othersList)
      .mockReturnValueOnce(delBooking)
      .mockReturnValueOnce(delPeriod)

    await expect(deleteVehicleBooking('booking-1')).rejects.toThrow(
      /still linked to an offer/i,
    )
  })

  it('never calls .single() for the booking fetch', async () => {
    const fetch = selectMaybeSingle({ data: null, error: null })
    mockFrom.mockReturnValueOnce(fetch)

    await deleteVehicleBooking('booking-1')

    expect(fetch.maybeSingle).toHaveBeenCalled()
    expect(fetch.single).not.toHaveBeenCalled()
  })
})
