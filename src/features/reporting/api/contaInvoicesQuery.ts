import { queryOptions } from '@tanstack/react-query'
import { contaClient } from '@shared/api/conta/client'
import { supabase } from '@shared/api/supabase'
import { requireCompanyId } from '../utils/requireCompanyId'
import {
  applyContaOurRefEnrichment,
  asContaOurRef,
  joinContaInvoicesWithLinks,
  summarizeContaInvoiceRows,
} from '../utils/contaInvoiceLinks'
import type {
  ContaInvoiceListHit,
  GridContaInvoiceLink,
} from '../utils/contaInvoiceLinks'
import type {
  ContaInvoiceLinkJob,
  ContaInvoiceReportResult,
  ContaInvoiceReportRow,
} from '../types'

const CONTA_PAGE_HITS = 100
const CONTA_MAX_PAGES = 50
/** Conta list omits orgReference; enrich missing Our refs via GET by id. */
const CONTA_OUR_REF_CONCURRENCY = 8

type ContaSearchResponse = {
  hits?: Array<ContaInvoiceListHit>
  hitCount?: number
  pageCount?: number
}

type JobMetaJoin = {
  id: string
  title: string
  jobnr: number | null
}

type JobInvoiceRow = {
  id: string
  job_id: string
  conta_invoice_id: string | null
  status: string
  invoice_data: Record<string, unknown> | null
  primary_job: JobMetaJoin | Array<JobMetaJoin> | null
  job_invoice_jobs: Array<{
    job_id: string
    job: JobMetaJoin | Array<JobMetaJoin> | null
  }> | null
}

function orgReferenceFromInvoiceData(
  invoiceData: Record<string, unknown> | null | undefined,
): string | null {
  if (!invoiceData || typeof invoiceData !== 'object') return null
  return asContaOurRef(
    typeof invoiceData.orgReference === 'string'
      ? invoiceData.orgReference
      : null,
  )
}

async function mapConcurrent<T, TResult>(
  items: Array<T>,
  concurrency: number,
  fn: (item: T) => Promise<TResult>,
): Promise<Array<TResult>> {
  if (items.length === 0) return []
  const results: Array<TResult> = new Array(items.length)
  let nextIndex = 0
  const workerCount = Math.min(concurrency, items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex
        nextIndex += 1
        results[index] = await fn(items[index])
      }
    }),
  )
  return results
}

/**
 * Conta search/list does not include `orgReference` (PDF “Vår ref”).
 * Fetch full invoices for rows still missing Our ref after list + Grid fallback.
 */
async function fetchMissingContaOurRefs({
  organizationId,
  rows,
}: {
  organizationId: string
  rows: Array<ContaInvoiceReportRow>
}): Promise<Map<string, string | null>> {
  const ids = [
    ...new Set(
      rows
        .filter((row) => !row.org_reference && row.conta_invoice_id)
        .map((row) => row.conta_invoice_id as string),
    ),
  ]
  const byId = new Map<string, string | null>()
  if (ids.length === 0) return byId

  await mapConcurrent(ids, CONTA_OUR_REF_CONCURRENCY, async (contaId) => {
    try {
      const full = (await contaClient.get(
        `/invoice/organizations/${organizationId}/invoices/${encodeURIComponent(contaId)}`,
      )) as { orgReference?: string | null }
      byId.set(contaId, asContaOurRef(full?.orgReference ?? null))
    } catch {
      byId.set(contaId, null)
    }
  })
  return byId
}

function asJobMeta(
  value: JobMetaJoin | Array<JobMetaJoin> | null | undefined,
): ContaInvoiceLinkJob | null {
  const row = Array.isArray(value) ? value[0] : value
  if (!row?.id) return null
  return {
    id: row.id,
    title: row.title,
    jobnr: row.jobnr,
  }
}

function jobsFromInvoiceRow(row: JobInvoiceRow): Array<ContaInvoiceLinkJob> {
  const byId = new Map<string, ContaInvoiceLinkJob>()
  const primary = asJobMeta(row.primary_job)
  if (primary) byId.set(primary.id, primary)
  for (const junction of row.job_invoice_jobs ?? []) {
    const job = asJobMeta(junction.job)
    if (job) byId.set(job.id, job)
  }
  return [...byId.values()]
}

async function fetchContaInvoicesInRange({
  organizationId,
  fromDate,
  toDate,
}: {
  organizationId: string
  fromDate: string
  toDate: string
}): Promise<Array<ContaInvoiceListHit>> {
  const all: Array<ContaInvoiceListHit> = []
  for (let page = 0; page < CONTA_MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      hits: String(CONTA_PAGE_HITS),
      page: String(page),
      sort: '-invoiceDate',
      fromDate,
      toDate,
    })
    const result = (await contaClient.get(
      `/invoice/organizations/${organizationId}/invoices?${params.toString()}`,
    )) as ContaSearchResponse

    const hits = result.hits ?? []
    all.push(...hits)

    const pageCount =
      typeof result.pageCount === 'number' && result.pageCount > 0
        ? result.pageCount
        : null
    if (pageCount != null) {
      if (page + 1 >= pageCount) break
    } else if (hits.length < CONTA_PAGE_HITS) {
      break
    }
  }
  return all
}

async function fetchGridContaInvoiceLinks(
  organizationId: string,
): Promise<Array<GridContaInvoiceLink>> {
  const { data, error } = await supabase
    .from('job_invoices')
    .select(
      `
      id,
      job_id,
      conta_invoice_id,
      status,
      invoice_data,
      primary_job:job_id ( id, title, jobnr ),
      job_invoice_jobs ( job_id, job:job_id ( id, title, jobnr ) )
    `,
    )
    .eq('organization_id', organizationId)
    .not('conta_invoice_id', 'is', null)

  if (error) throw error

  return ((data ?? []) as unknown as Array<JobInvoiceRow>).map((row) => ({
    id: row.id,
    job_id: row.job_id,
    conta_invoice_id: row.conta_invoice_id,
    status: row.status,
    org_reference: orgReferenceFromInvoiceData(row.invoice_data),
    jobs: jobsFromInvoiceRow(row),
  }))
}

export function reportContaInvoicesQuery({
  companyId,
  organizationId,
  fromDate,
  toDate,
}: {
  companyId: string
  organizationId: string
  fromDate: string
  toDate: string
}) {
  return queryOptions({
    queryKey: [
      'reporting',
      'conta-invoices',
      companyId,
      organizationId,
      fromDate,
      toDate,
    ] as const,
    queryFn: async (): Promise<ContaInvoiceReportResult> => {
      requireCompanyId(companyId)
      if (!organizationId) {
        throw new Error('Conta organization is not configured for this company')
      }

      const [hits, links] = await Promise.all([
        fetchContaInvoicesInRange({ organizationId, fromDate, toDate }),
        fetchGridContaInvoiceLinks(organizationId),
      ])

      const joined = joinContaInvoicesWithLinks(hits, links)
      const ourRefByContaId = await fetchMissingContaOurRefs({
        organizationId,
        rows: joined,
      })
      const rows = applyContaOurRefEnrichment(joined, ourRefByContaId)
      return {
        organization_id: organizationId,
        rows,
        summary: summarizeContaInvoiceRows(rows),
      }
    },
  })
}
