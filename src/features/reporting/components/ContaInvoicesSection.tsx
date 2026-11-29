import * as React from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Badge, Button, Card, Flex, Text } from '@radix-ui/themes'
import ReportTableSkeleton from '@shared/ui/components/ReportTableSkeleton'
import {
  VirtualIndexTable,
  useClientSort,
  useVirtualIndexTable,
} from '@shared/ui/index-table'
import { formatCurrency, formatDate, formatJobNumber } from '../utils/format'
import { compareValues } from '../utils/sort'
import { ReportTableShell } from './ReportTableShell'
import { ConnectContaInvoiceToJobDialog } from './ConnectContaInvoiceToJobDialog'
import type { IndexColumn } from '@shared/ui/index-table'
import type {
  ContaInvoiceLinkFilter,
  ContaInvoiceReportRow,
  ContaInvoiceReportSummary,
} from '../types'

type SortKey =
  | 'invoice_number'
  | 'customer_name'
  | 'org_reference'
  | 'invoice_date'
  | 'sum_total'
  | 'linked'

const COLUMNS: Array<IndexColumn<SortKey>> = [
  { id: 'invoice_number', header: 'Invoice #', sortable: true },
  { id: 'customer_name', header: 'Customer', sortable: true },
  { id: 'org_reference', header: 'Our ref', sortable: true },
  { id: 'invoice_date', header: 'Date', sortable: true },
  { id: 'sum_total', header: 'Total', sortable: true, align: 'end' },
  { id: 'linked', header: 'Job link', sortable: true },
]

const GRID =
  'minmax(88px, 0.7fr) minmax(140px, 1.4fr) minmax(120px, 1.2fr) minmax(90px, 0.8fr) minmax(90px, 0.8fr) minmax(140px, 1.3fr)'

const FILTERS: Array<{
  value: ContaInvoiceLinkFilter
  label: string
  count: (s: ContaInvoiceReportSummary) => number
  amount: (s: ContaInvoiceReportSummary) => number
  hint: string
}> = [
  {
    value: 'all',
    label: 'All Conta invoices',
    count: (s) => s.total_count,
    amount: (s) => s.total_amount,
    hint: 'In date range',
  },
  {
    value: 'unlinked',
    label: 'No job connected',
    count: (s) => s.unlinked_count,
    amount: (s) => s.unlinked_amount,
    hint: 'Never linked in Grid',
  },
  {
    value: 'linked',
    label: 'Connected to a job',
    count: (s) => s.linked_count,
    amount: (s) => s.linked_amount,
    hint: 'Has job_invoices link',
  },
]

function linkedJobsLabel(row: ContaInvoiceReportRow): string {
  if (!row.linked || row.linked_jobs.length === 0) return 'Not linked'
  return row.linked_jobs
    .map((j) =>
      j.jobnr != null ? `#${formatJobNumber(j.jobnr)} ${j.title}` : j.title,
    )
    .join(', ')
}

export function ContaInvoicesSection({
  companyId,
  organizationId,
  rows,
  summary,
  loading,
}: {
  companyId: string
  organizationId: string
  rows: Array<ContaInvoiceReportRow>
  summary: ContaInvoiceReportSummary
  loading: boolean
}) {
  const navigate = useNavigate()
  const [filter, setFilter] = React.useState<ContaInvoiceLinkFilter>('unlinked')
  const [connectRow, setConnectRow] =
    React.useState<ContaInvoiceReportRow | null>(null)
  const { sortBy, sortDir, handleSort } = useClientSort<SortKey>(
    'invoice_date',
    'desc',
  )

  const filtered = React.useMemo(() => {
    if (filter === 'unlinked') return rows.filter((r) => !r.linked)
    if (filter === 'linked') return rows.filter((r) => r.linked)
    return rows
  }, [rows, filter])

  const sorted = React.useMemo(() => {
    return [...filtered].sort((a, b) => {
      if (sortBy === 'linked') {
        return compareValues(a.linked ? 1 : 0, b.linked ? 1 : 0, sortDir)
      }
      return compareValues(a[sortBy], b[sortBy], sortDir)
    })
  }, [filtered, sortBy, sortDir])

  const { scrollRef, rowVirtualizer } = useVirtualIndexTable({
    rows: sorted,
    getRowId: (r) => r.row_id,
    estimateRowSize: 44,
  })

  return (
    <Flex direction="column" gap="3" style={{ flex: 1, minHeight: 0 }}>
      <Flex gap="3" wrap="wrap" style={{ flexShrink: 0 }}>
        {loading
          ? FILTERS.map((f) => (
              <Card
                key={f.value}
                size="2"
                style={{ minWidth: 140, flex: '1 1 140px' }}
              >
                <ReportTableSkeleton columnCount={1} rowCount={2} />
              </Card>
            ))
          : FILTERS.map((f) => {
              const active = f.value === filter
              const count = f.count(summary)
              const emphasizeUnlinked =
                f.value === 'unlinked' && summary.unlinked_count > 0
              return (
                <Card
                  key={f.value}
                  size="2"
                  style={{
                    minWidth: 140,
                    flex: '1 1 140px',
                    cursor: 'pointer',
                    outline: active
                      ? emphasizeUnlinked
                        ? '2px solid var(--orange-9)'
                        : '2px solid var(--accent-9)'
                      : undefined,
                  }}
                  onClick={() => setFilter(f.value)}
                >
                  <Flex direction="column" gap="1">
                    <Text size="1" color="gray">
                      {f.label}
                    </Text>
                    <Text
                      size="5"
                      weight="bold"
                      color={emphasizeUnlinked ? 'orange' : undefined}
                    >
                      {count}
                    </Text>
                    <Text size="1" color="gray">
                      {formatCurrency(f.amount(summary))} · {f.hint}
                    </Text>
                  </Flex>
                </Card>
              )
            })}
      </Flex>

      <ReportTableShell fillAvailable>
        <VirtualIndexTable
          rows={sorted}
          columns={COLUMNS}
          gridTemplateColumns={GRID}
          getRowId={(r) => r.row_id}
          selectable={false}
          renderCell={(row, colId) => {
            switch (colId) {
              case 'invoice_number':
                return (
                  <Flex align="center" gap="2">
                    <Text size="2" weight="medium">
                      #{row.invoice_number}
                    </Text>
                    {!row.linked ? (
                      <Badge color="orange" variant="soft" size="1">
                        Unlinked
                      </Badge>
                    ) : null}
                  </Flex>
                )
              case 'customer_name':
                return (
                  <Text size="2" truncate>
                    {row.customer_name ?? '—'}
                  </Text>
                )
              case 'org_reference':
                return (
                  <Text size="2" color="gray" truncate>
                    {row.org_reference ?? '—'}
                  </Text>
                )
              case 'invoice_date':
                return (
                  <Text size="2" color="gray">
                    {formatDate(row.invoice_date)}
                  </Text>
                )
              case 'sum_total':
                return (
                  <Text size="2">
                    {row.sum_total != null
                      ? formatCurrency(row.sum_total)
                      : '—'}
                  </Text>
                )
              case 'linked':
                return (
                  <Text
                    size="2"
                    color={row.linked ? undefined : 'orange'}
                    truncate
                  >
                    {linkedJobsLabel(row)}
                  </Text>
                )
              default:
                return null
            }
          }}
          renderRowActions={(row) =>
            row.linked ? (
              <Button
                size="1"
                variant="soft"
                onClick={(e) => {
                  e.stopPropagation()
                  const jobId = row.linked_jobs[0]?.id
                  if (!jobId) return
                  navigate({
                    to: '/jobs',
                    search: {
                      jobId,
                      recurringJobId: undefined,
                      tab: 'invoice',
                    },
                  })
                }}
              >
                Open job
              </Button>
            ) : (
              <Button
                size="1"
                variant="solid"
                color="orange"
                onClick={(e) => {
                  e.stopPropagation()
                  setConnectRow(row)
                }}
              >
                Connect
              </Button>
            )
          }
          actionsColumnWidth="96px"
          sortBy={sortBy}
          sortDir={sortDir}
          onSort={handleSort}
          scrollRef={scrollRef}
          rowVirtualizer={rowVirtualizer}
          isLoading={loading}
          emptyMessage={
            filter === 'unlinked'
              ? 'All Conta invoices in this range are linked to a job.'
              : filter === 'linked'
                ? 'No Conta invoices linked to jobs in this range.'
                : 'No Conta invoices in this date range.'
          }
          footerCount={sorted.length}
          horizontalScroll
        />
      </ReportTableShell>

      <ConnectContaInvoiceToJobDialog
        open={connectRow != null}
        onOpenChange={(next) => {
          if (!next) setConnectRow(null)
        }}
        companyId={companyId}
        organizationId={organizationId}
        invoice={connectRow}
      />
    </Flex>
  )
}
