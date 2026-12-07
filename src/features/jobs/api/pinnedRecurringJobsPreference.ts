import { supabase } from '@shared/api/supabase'
import type { Json } from '@shared/types/database.types'

/** Company-scoped pinned recurring job IDs under profiles.preferences. */
export const PINNED_RECURRING_JOBS_PREF_KEY =
  'pinned_recurring_job_ids_by_company'

type ProfilePrefsRow = {
  display_name: string | null
  first_name: string | null
  last_name: string | null
  phone: string | null
  bio: string | null
  avatar_url: string | null
  preferences: Record<string, unknown>
}

function asPrefsRecord(value: unknown): Record<string, unknown> {
  if (value != null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

/** Exported for unit tests — read pinned IDs for one company. */
export function parsePinnedRecurringJobIds(
  preferences: unknown,
  companyId: string,
): Array<string> {
  const prefs = asPrefsRecord(preferences)
  const byCompany = prefs[PINNED_RECURRING_JOBS_PREF_KEY]
  if (
    byCompany == null ||
    typeof byCompany !== 'object' ||
    Array.isArray(byCompany)
  ) {
    return []
  }
  const raw = (byCompany as Record<string, unknown>)[companyId]
  if (!Array.isArray(raw)) return []
  const ids: Array<string> = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

/** Merge company pin list into preferences JSON (immutable). */
export function withPinnedRecurringJobIds(
  preferences: unknown,
  companyId: string,
  ids: Array<string>,
): Record<string, unknown> {
  const prefs = asPrefsRecord(preferences)
  const prevByCompany = asPrefsRecord(prefs[PINNED_RECURRING_JOBS_PREF_KEY])
  const unique: Array<string> = []
  const seen = new Set<string>()
  for (const id of ids) {
    const trimmed = id.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    unique.push(trimmed)
  }
  return {
    ...prefs,
    [PINNED_RECURRING_JOBS_PREF_KEY]: {
      ...prevByCompany,
      [companyId]: unique,
    },
  }
}

async function fetchMyProfileForPrefs(): Promise<ProfilePrefsRow | null> {
  const { data: userData, error: userErr } = await supabase.auth.getUser()
  if (userErr) throw userErr
  const userId = userData.user?.id
  if (!userId) return null

  const { data, error } = await supabase
    .from('profiles')
    .select(
      'display_name, first_name, last_name, phone, bio, avatar_url, preferences',
    )
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null

  return {
    display_name: data.display_name,
    first_name: data.first_name,
    last_name: data.last_name,
    phone: data.phone,
    bio: data.bio,
    avatar_url: data.avatar_url,
    preferences: asPrefsRecord(data.preferences),
  }
}

export function pinnedRecurringJobsPreferenceQuery({
  userId,
  companyId,
}: {
  userId: string
  companyId: string
}) {
  return {
    queryKey: ['profile', userId, 'pinned-recurring-jobs', companyId] as const,
    queryFn: async (): Promise<Array<string>> => {
      const { data, error } = await supabase
        .from('profiles')
        .select('preferences')
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throw error
      return parsePinnedRecurringJobIds(data?.preferences, companyId)
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  }
}

export async function savePinnedRecurringJobIds({
  companyId,
  ids,
}: {
  companyId: string
  ids: Array<string>
}): Promise<Array<string>> {
  const profile = await fetchMyProfileForPrefs()
  if (!profile) throw new Error('Not signed in')

  const nextIds = parsePinnedRecurringJobIds(
    withPinnedRecurringJobIds(profile.preferences, companyId, ids),
    companyId,
  )
  const preferences = withPinnedRecurringJobIds(
    profile.preferences,
    companyId,
    nextIds,
  )

  const { error } = await supabase.rpc('update_my_profile', {
    p_display_name: profile.display_name ?? '',
    p_first_name: profile.first_name ?? '',
    p_last_name: profile.last_name ?? '',
    p_phone: profile.phone ?? '',
    p_bio: profile.bio ?? '',
    p_avatar_path: profile.avatar_url ?? '',
    p_preferences: preferences as Json,
  })
  if (error) throw error
  return nextIds
}
