import { describe, expect, it } from 'vitest'
import {
  PINNED_RECURRING_JOBS_PREF_KEY,
  parsePinnedRecurringJobIds,
  withPinnedRecurringJobIds,
} from './pinnedRecurringJobsPreference'

describe('parsePinnedRecurringJobIds', () => {
  it('returns empty when preference key is missing', () => {
    expect(parsePinnedRecurringJobIds({}, 'co-1')).toEqual([])
    expect(parsePinnedRecurringJobIds(null, 'co-1')).toEqual([])
  })

  it('reads company-scoped string ids and drops junk', () => {
    expect(
      parsePinnedRecurringJobIds(
        {
          [PINNED_RECURRING_JOBS_PREF_KEY]: {
            'co-1': [' a ', 'b', 'a', '', 3, null],
            'co-2': ['other'],
          },
        },
        'co-1',
      ),
    ).toEqual(['a', 'b'])
  })
})

describe('withPinnedRecurringJobIds', () => {
  it('merges one company without clobbering others', () => {
    const next = withPinnedRecurringJobIds(
      {
        keyboard_shortcuts: { 'create.job': 'Mod+J' },
        [PINNED_RECURRING_JOBS_PREF_KEY]: {
          'co-2': ['keep'],
        },
      },
      'co-1',
      ['x', 'x', ' y '],
    )
    expect(next.keyboard_shortcuts).toEqual({ 'create.job': 'Mod+J' })
    expect(next[PINNED_RECURRING_JOBS_PREF_KEY]).toEqual({
      'co-2': ['keep'],
      'co-1': ['x', 'y'],
    })
  })
})
