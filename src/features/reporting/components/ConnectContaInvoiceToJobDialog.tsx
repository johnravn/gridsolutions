import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Badge,
  Box,
  Button,
  Dialog,
  Flex,
  Spinner,
  Text,
  TextField,
} from '@radix-ui/themes'
import { Link as LinkIcon, Search } from 'iconoir-react'
import { supabase } from '@shared/api/supabase'
import { useToast } from '@shared/ui/toast/ToastProvider'
import { jobsIndexQuery } from '@features/jobs/api/queries'
import { linkContaInvoiceByNumber } from '@features/jobs/api/linkContaInvoice'
import { formatCurrency, formatDate, formatJobNumber } from '../utils/format'
import type { ContaInvoiceReportRow } from '../types'
import type { JobListRow } from '@features/jobs/types'

function jobLabel(job: JobListRow): string {
  const nr = job.jobnr != null ? `#${formatJobNumber(job.jobnr)} ` : ''
  return `${nr}${job.title}`
}

export function ConnectContaInvoiceToJobDialog({
  open,
  onOpenChange,
  companyId,
  organizationId,
  invoice,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyId: string
  organizationId: string
  invoice: ContaInvoiceReportRow | null
}) {
  const qc = useQueryClient()
  const { success, error: toastError } = useToast()
  const [search, setSearch] = React.useState('')
  const [debouncedSearch, setDebouncedSearch] = React.useState('')
  const [selectedJob, setSelectedJob] = React.useState<JobListRow | null>(null)

  React.useEffect(() => {
    if (!open) {
      setSearch('')
      setDebouncedSearch('')
      setSelectedJob(null)
      return
    }
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(t)
  }, [search, open])

  const jobsQuery = useQuery({
    ...jobsIndexQuery({
      companyId,
      search: debouncedSearch,
      includeArchived: false,
      maxRows: 40,
      sortBy: 'start_at',
      sortDir: 'desc',
    }),
    enabled: open && !!companyId,
  })

  const jobs = jobsQuery.data ?? []

  const linkMutation = useMutation({
    mutationFn: async (job: JobListRow) => {
      if (!invoice) throw new Error('No Conta invoice selected.')
      const { data: auth } = await supabase.auth.getUser()
      return linkContaInvoiceByNumber({
        jobId: job.id,
        organizationId,
        invoiceNumber: invoice.invoice_number,
        jobMeta: {
          id: job.id,
          title: job.title,
          jobnr: job.jobnr,
        },
        createdByUserId: auth.user?.id ?? null,
      })
    },
    onSuccess: (result, job) => {
      void qc.invalidateQueries({ queryKey: ['reporting', 'conta-invoices'] })
      void qc.invalidateQueries({
        queryKey: ['jobs', job.id, 'money', 'sales-invoices'],
      })
      void qc.invalidateQueries({ queryKey: ['jobs', job.id, 'invoices'] })
      void qc.invalidateQueries({ queryKey: ['jobs', job.id, 'money'] })

      if (result.kind === 'already_linked') {
        success(
          'Already linked',
          `Conta invoice #${result.contaInvoiceId} is already linked to this job.`,
        )
      } else if (result.kind === 'added_to_existing') {
        const other =
          result.primaryJob.jobnr != null
            ? `#${result.primaryJob.jobnr} ${result.primaryJob.title}`
            : result.primaryJob.title
        success(
          'Job added to Conta invoice',
          `Invoice #${result.contaInvoiceId} was already on ${other}. This job is now included (multi-job link).`,
        )
      } else {
        success(
          'Conta invoice linked',
          `Invoice #${result.contaInvoiceId} is linked to ${jobLabel(job)}.`,
        )
      }
      onOpenChange(false)
    },
    onError: (e: unknown) => {
      toastError(
        'Could not link Conta invoice',
        e instanceof Error ? e.message : 'Please try again.',
      )
    },
  })

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content style={{ maxWidth: 480 }}>
        <Dialog.Title>Connect Conta invoice to job</Dialog.Title>
        <Dialog.Description size="2" mb="3">
          Pick a Grid job to attach this Conta sales invoice. Uses the same link
          path as the Invoice tab (by Conta invoice number).
        </Dialog.Description>

        {invoice ? (
          <Box
            mb="3"
            p="3"
            style={{
              background: 'var(--gray-a2)',
              borderRadius: 'var(--radius-3)',
            }}
          >
            <Flex direction="column" gap="1">
              <Flex align="center" gap="2">
                <Text size="2" weight="medium">
                  Conta #{invoice.invoice_number}
                </Text>
                {invoice.status ? (
                  <Badge color="gray" variant="soft">
                    {invoice.status}
                  </Badge>
                ) : null}
              </Flex>
              <Text size="2" color="gray">
                {invoice.customer_name ?? 'No customer'} ·{' '}
                {formatDate(invoice.invoice_date)}
                {invoice.sum_total != null
                  ? ` · ${formatCurrency(invoice.sum_total)}`
                  : ''}
              </Text>
            </Flex>
          </Box>
        ) : null}

        <Text as="div" size="2" mb="1" weight="medium">
          Job
        </Text>
        {selectedJob ? (
          <Flex align="center" gap="2" mb="3">
            <Box
              style={{
                flex: 1,
                padding: '8px 12px',
                background: 'var(--gray-a2)',
                borderRadius: 'var(--radius-2)',
              }}
            >
              <Text size="2">{jobLabel(selectedJob)}</Text>
              {selectedJob.customer?.name ? (
                <Text size="1" color="gray" as="div">
                  {selectedJob.customer.name}
                </Text>
              ) : null}
            </Box>
            <Button
              size="2"
              variant="soft"
              onClick={() => setSelectedJob(null)}
              disabled={linkMutation.isPending}
            >
              Change
            </Button>
          </Flex>
        ) : (
          <Box mb="3">
            <TextField.Root
              size="2"
              placeholder="Search job #, title, customer…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            >
              <TextField.Slot>
                <Search width={14} height={14} />
              </TextField.Slot>
            </TextField.Root>
            <Box
              mt="2"
              style={{
                maxHeight: 220,
                overflow: 'auto',
                border: '1px solid var(--gray-a5)',
                borderRadius: 'var(--radius-2)',
              }}
            >
              {jobsQuery.isLoading ? (
                <Flex align="center" justify="center" p="4" gap="2">
                  <Spinner size="1" />
                  <Text size="2" color="gray">
                    Loading jobs…
                  </Text>
                </Flex>
              ) : jobs.length === 0 ? (
                <Box p="3">
                  <Text size="2" color="gray">
                    {debouncedSearch
                      ? 'No jobs match that search.'
                      : 'No jobs found.'}
                  </Text>
                </Box>
              ) : (
                jobs.map((job) => (
                  <Box
                    key={job.id}
                    px="3"
                    py="2"
                    style={{
                      cursor: 'pointer',
                      borderBottom: '1px solid var(--gray-a3)',
                    }}
                    onClick={() => setSelectedJob(job)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedJob(job)
                      }
                    }}
                    role="button"
                    tabIndex={0}
                  >
                    <Text size="2" weight="medium">
                      {jobLabel(job)}
                    </Text>
                    <Text size="1" color="gray" as="div">
                      {job.customer?.name ?? 'No customer'} · {job.status}
                    </Text>
                  </Box>
                ))
              )}
            </Box>
          </Box>
        )}

        <Flex gap="2" justify="end" mt="2">
          <Dialog.Close>
            <Button
              variant="soft"
              color="gray"
              disabled={linkMutation.isPending}
            >
              Cancel
            </Button>
          </Dialog.Close>
          <Button
            disabled={!selectedJob || !invoice || linkMutation.isPending}
            onClick={() => {
              if (selectedJob) linkMutation.mutate(selectedJob)
            }}
          >
            <Flex align="center" gap="1">
              {linkMutation.isPending ? (
                <Spinner size="1" />
              ) : (
                <LinkIcon width={14} height={14} />
              )}
              {linkMutation.isPending ? 'Connecting…' : 'Connect to job'}
            </Flex>
          </Button>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  )
}
