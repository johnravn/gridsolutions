import { describe, expect, it } from 'vitest'
import { prefillLoggingWhenFromBooking } from './loggingBookingPrefill'
import { resolveBookingScheduleTimes } from './timeEntryRange'

describe('resolveBookingScheduleTimes', () => {
  it('returns null without a booking start (keep today’s defaults)', () => {
    expect(
      resolveBookingScheduleTimes({ startAt: null, endAt: null }),
    ).toBeNull()
    expect(
      resolveBookingScheduleTimes({
        startAt: '',
        endAt: '2026-06-15T18:00:00.000Z',
      }),
    ).toBeNull()
    expect(
      resolveBookingScheduleTimes({
        startAt: 'not-a-date',
        endAt: '2026-06-15T18:00:00.000Z',
      }),
    ).toBeNull()
  })

  it('uses the booking start and end when both are valid', () => {
    expect(
      resolveBookingScheduleTimes({
        startAt: '2026-06-15T08:00:00.000Z',
        endAt: '2026-06-15T16:00:00.000Z',
      }),
    ).toEqual({
      startAt: '2026-06-15T08:00:00.000Z',
      endAt: '2026-06-15T16:00:00.000Z',
    })
  })

  it('falls back to a 1-hour end when end is missing or not after start', () => {
    const startAt = '2026-06-15T08:00:00.000Z'
    const expectedEnd = new Date(
      new Date(startAt).getTime() + 60 * 60 * 1000,
    ).toISOString()

    expect(resolveBookingScheduleTimes({ startAt, endAt: null })).toEqual({
      startAt,
      endAt: expectedEnd,
    })
    expect(resolveBookingScheduleTimes({ startAt, endAt: startAt })).toEqual({
      startAt,
      endAt: expectedEnd,
    })
  })
})

describe('prefillLoggingWhenFromBooking', () => {
  const booking = {
    start_at: new Date(2026, 5, 15, 9, 0, 0).toISOString(),
    end_at: new Date(2026, 5, 15, 17, 0, 0).toISOString(),
  }

  it('prefills range mode with the booking schedule', () => {
    expect(
      prefillLoggingWhenFromBooking({ booking, timeMode: 'range' }),
    ).toEqual({
      startAt: booking.start_at,
      endAt: booking.end_at,
      hoursInput: '8',
    })
  })

  it('prefills hours mode from booking start day with capped duration', () => {
    const result = prefillLoggingWhenFromBooking({
      booking,
      timeMode: 'hours',
    })
    expect(result).not.toBeNull()
    expect(result!.hoursInput).toBe('8')
    const start = new Date(result!.startAt)
    expect(start.getFullYear()).toBe(2026)
    expect(start.getMonth()).toBe(5)
    expect(start.getDate()).toBe(15)
    expect(start.getHours()).toBe(0)
    expect(new Date(result!.endAt).getTime() - start.getTime()).toBe(
      8 * 60 * 60 * 1000,
    )
  })

  it('caps multi-day bookings at 24 hours in hours mode', () => {
    const multiDay = {
      start_at: new Date(2026, 5, 15, 9, 0, 0).toISOString(),
      end_at: new Date(2026, 5, 17, 17, 0, 0).toISOString(),
    }
    const result = prefillLoggingWhenFromBooking({
      booking: multiDay,
      timeMode: 'hours',
    })
    expect(result?.hoursInput).toBe('24')
  })

  it('returns null when the booking has no start (caller keeps defaults)', () => {
    expect(
      prefillLoggingWhenFromBooking({
        booking: { start_at: null, end_at: null },
        timeMode: 'range',
      }),
    ).toBeNull()
  })
})
