import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  Checkbox,
  Flex,
  IconButton,
  Popover,
  Text,
} from '@radix-ui/themes'
import { MoreHoriz, Pin } from 'iconoir-react'
import { useToast } from '@shared/ui/toast/ToastProvider'
import { PopoverTrigger } from '@shared/ui/radixAsChild'
import { recurringJobsIndexQuery } from '../api/recurringJobQueries'
import {
  pinnedRecurringJobsPreferenceQuery,
  savePinnedRecurringJobIds,
} from '../api/pinnedRecurringJobsPreference'

type TriggerVariant = 'header' | 'collapse'

export default function PinRecurringJobsPopover({
  companyId,
  userId,
  variant = 'header',
}: {
  companyId: string
  userId: string
  /** header = page filter row; collapse = recurring strip … control */
  variant?: TriggerVariant
}) {
  const qc = useQueryClient()
  const { success, error: toastError } = useToast()
  const [open, setOpen] = React.useState(false)

  // Checklist is company-wide; pins remain a personal preference.
  const companySeriesQuery = useQuery({
    ...recurringJobsIndexQuery({
      companyId,
      includeArchived: false,
    }),
    enabled: open && !!companyId && !!userId,
  })

  const pinnedQuery = useQuery({
    ...pinnedRecurringJobsPreferenceQuery({ userId, companyId }),
    enabled: !!companyId && !!userId,
  })

  const pinnedSet = React.useMemo(
    () => new Set(pinnedQuery.data ?? []),
    [pinnedQuery.data],
  )

  const saveMut = useMutation({
    mutationFn: (ids: Array<string>) =>
      savePinnedRecurringJobIds({ companyId, ids }),
    onSuccess: async (ids) => {
      qc.setQueryData(
        pinnedRecurringJobsPreferenceQuery({ userId, companyId }).queryKey,
        ids,
      )
      await qc.invalidateQueries({
        queryKey: ['profile', userId, 'pinned-recurring-jobs', companyId],
      })
      success('Pins updated', 'Recurring jobs pin list saved')
    },
    onError: (e) => {
      toastError(
        'Could not save pins',
        e instanceof Error ? e.message : 'Unknown error',
      )
    },
  })

  const toggleId = (id: string, checked: boolean) => {
    const current = pinnedQuery.data ?? []
    const next = checked
      ? current.includes(id)
        ? current
        : [...current, id]
      : current.filter((x) => x !== id)
    void saveMut.mutateAsync(next)
  }

  const series = companySeriesQuery.data ?? []
  const pinCount = pinnedQuery.data?.length ?? 0

  const triggerButton =
    variant === 'header' ? (
      <Box className="split-header-icon-wrap">
        <IconButton
          className="split-header-icon-button"
          variant="ghost"
          size="3"
          aria-label="Pin recurring jobs"
          title="Pin recurring jobs"
        >
          <Pin width={22} height={22} />
        </IconButton>
        {pinCount > 0 && (
          <Box aria-hidden className="split-header-icon-badge">
            {pinCount}
          </Box>
        )}
      </Box>
    ) : (
      <IconButton
        size="1"
        variant="ghost"
        color="gray"
        aria-label="Choose pinned recurring jobs"
        title="Choose pinned recurring jobs"
        onClick={(e) => e.stopPropagation()}
        style={{ flexShrink: 0 }}
      >
        <MoreHoriz width={16} height={16} />
      </IconButton>
    )

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      <Popover.Content
        align="end"
        side="bottom"
        sideOffset={8}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 300,
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: 'min(70vh, 420px)',
          overflowY: 'auto',
          padding: 12,
        }}
      >
        <Flex direction="column" gap="3">
          <Box>
            <Text size="2" weight="medium">
              Pin recurring jobs
            </Text>
            <Text size="1" color="gray" as="p" mt="1">
              Checked series stay at the top of your Jobs list. Any company
              recurring job can be pinned; pins are only for you.
            </Text>
          </Box>
          {companySeriesQuery.isLoading ? (
            <Text size="2" color="gray">
              Loading…
            </Text>
          ) : series.length === 0 ? (
            <Text size="2" color="gray">
              No recurring jobs in this company.
            </Text>
          ) : (
            <Flex direction="column" gap="2">
              {series.map((row) => {
                const checked = pinnedSet.has(row.id)
                return (
                  <Text
                    as="label"
                    size="2"
                    key={row.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                      cursor: saveMut.isPending ? 'wait' : 'pointer',
                    }}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={saveMut.isPending}
                      onCheckedChange={(value) => {
                        toggleId(row.id, value === true)
                      }}
                      style={{ marginTop: 2 }}
                    />
                    <span style={{ minWidth: 0 }}>
                      <Text size="2" as="span">
                        {row.title}
                      </Text>
                      {row.customer?.name ? (
                        <Text size="1" color="gray" as="div">
                          {row.customer.name}
                        </Text>
                      ) : null}
                    </span>
                  </Text>
                )
              })}
            </Flex>
          )}
        </Flex>
      </Popover.Content>
    </Popover.Root>
  )
}
