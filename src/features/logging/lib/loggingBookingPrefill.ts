import {
  formatHoursInput,
  hoursFromRangeOrDefault,
  hoursToRange,
} from './timeEntryHours'
import { resolveBookingScheduleTimes } from './timeEntryRange'
import type { TimeInputMode } from './timeEntryHours'

export type LoggingBookingSchedule = {
  start_at: string | null | undefined
  end_at: string | null | undefined
}

export type LoggingWhenPrefill = {
  startAt: string
  endAt: string
  hoursInput: string
}

/**
 * Build When-field values when opening the hours form from a booking/job.
 * Range mode uses the scheduled window; hours mode uses that window's
 * duration (capped at 24h) from local midnight on the booking start day.
 * Returns null when the booking has no usable start — keep today's defaults.
 */
export function prefillLoggingWhenFromBooking({
  booking,
  timeMode,
}: {
  booking: LoggingBookingSchedule
  timeMode: TimeInputMode
}): LoggingWhenPrefill | null {
  const schedule = resolveBookingScheduleTimes({
    startAt: booking.start_at,
    endAt: booking.end_at,
  })
  if (!schedule) return null

  if (timeMode === 'hours') {
    const hours = hoursFromRangeOrDefault(schedule.startAt, schedule.endAt)
    const range = hoursToRange(schedule.startAt, hours)
    return {
      startAt: range.startAt,
      endAt: range.endAt,
      hoursInput: formatHoursInput(hours),
    }
  }

  return {
    startAt: schedule.startAt,
    endAt: schedule.endAt,
    hoursInput: formatHoursInput(
      hoursFromRangeOrDefault(schedule.startAt, schedule.endAt),
    ),
  }
}
