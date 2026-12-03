import { supabase } from '@shared/api/supabase'
import { clearOfferTimePeriodRefs } from './clearOfferTimePeriodRefs'

export type DeleteVehicleBookingResult = {
  /** True when the booking's time period was removed (no other vehicles used it). */
  deletedTimePeriod: boolean
}

function isMissingRowError(
  error: {
    code?: string
    message?: string
  } | null,
): boolean {
  if (!error) return false
  // PostgREST: 406 / PGRST116 when .single() finds 0 rows
  return (
    error.code === 'PGRST116' ||
    /Cannot coerce the result to a single JSON object/i.test(
      error.message ?? '',
    ) ||
    /JSON object requested, multiple \(or no\) rows returned/i.test(
      error.message ?? '',
    )
  )
}

function userFacingDeleteError(error: unknown): Error {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: string }).message ?? '')
      : ''

  if (
    /offer_transport_items_time_period_id_fkey|offer_equipment_items_time_period_id_fkey|offer_crew_items_time_period_id_fkey|foreign key/i.test(
      message,
    )
  ) {
    return new Error(
      'Could not remove the associated time period because it is still linked to an offer. Clear the offer link and try again.',
    )
  }

  if (error instanceof Error) return error
  return new Error(message || 'Failed to delete vehicle booking')
}

/**
 * Delete a reserved vehicle booking. When no other vehicles share its time
 * period, offer line refs are cleared and the period is deleted — matching
 * Transport tab copy: “associated time period deleted if no other vehicles
 * use it.”
 *
 * Idempotent when the booking row is already gone (retry-safe after a
 * partial failure). Never uses bare `.single()` for the fetch.
 */
export async function deleteVehicleBooking(
  bookingId: string,
): Promise<DeleteVehicleBookingResult> {
  if (!bookingId) {
    throw new Error('bookingId is required')
  }

  const { data: booking, error: fetchErr } = await supabase
    .from('reserved_vehicles')
    .select('id, time_period_id')
    .eq('id', bookingId)
    .maybeSingle()

  if (fetchErr) {
    if (isMissingRowError(fetchErr)) {
      return { deletedTimePeriod: false }
    }
    throw userFacingDeleteError(fetchErr)
  }

  if (!booking) {
    // Already deleted — treat as success (retry after partial failure).
    return { deletedTimePeriod: false }
  }

  const timePeriodId = booking.time_period_id

  const { data: otherBookings, error: checkErr } = await supabase
    .from('reserved_vehicles')
    .select('id')
    .eq('time_period_id', timePeriodId)
    .neq('id', bookingId)

  if (checkErr) throw userFacingDeleteError(checkErr)

  const soleUserOfPeriod = !otherBookings || otherBookings.length === 0

  // Clear offer refs before removing the booking/period so a mid-flight
  // failure does not leave a RESTRICT (legacy) or confusing half-state.
  if (soleUserOfPeriod) {
    try {
      await clearOfferTimePeriodRefs(timePeriodId)
    } catch (e) {
      throw userFacingDeleteError(e)
    }
  }

  const { error: deleteErr } = await supabase
    .from('reserved_vehicles')
    .delete()
    .eq('id', bookingId)

  if (deleteErr) throw userFacingDeleteError(deleteErr)

  if (!soleUserOfPeriod) {
    return { deletedTimePeriod: false }
  }

  const { error: tpDeleteErr } = await supabase
    .from('time_periods')
    .delete()
    .eq('id', timePeriodId)

  if (tpDeleteErr) throw userFacingDeleteError(tpDeleteErr)

  return { deletedTimePeriod: true }
}
