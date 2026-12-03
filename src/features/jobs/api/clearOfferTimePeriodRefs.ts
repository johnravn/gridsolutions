import { supabase } from '@shared/api/supabase'

const OFFER_TIME_PERIOD_TABLES = [
  'offer_equipment_items',
  'offer_crew_items',
  'offer_transport_items',
] as const

/**
 * Disconnect offer basis lines from a job time period before the period is
 * removed. Offer lines keep pricing/qty; only the period link is cleared.
 * Safe to call when no rows match. Callers should still delete the period
 * after reserved_* rows no longer need it.
 */
export async function clearOfferTimePeriodRefs(
  timePeriodId: string,
): Promise<void> {
  if (!timePeriodId) {
    throw new Error('timePeriodId is required to clear offer period refs')
  }

  const results = await Promise.all(
    OFFER_TIME_PERIOD_TABLES.map((table) =>
      supabase
        .from(table)
        .update({ time_period_id: null })
        .eq('time_period_id', timePeriodId),
    ),
  )

  const firstError = results.find((r) => r.error)?.error
  if (firstError) throw firstError
}
