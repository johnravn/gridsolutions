import type {
  ContaInvoiceLinkJob,
  ContaInvoiceReportRow,
  ContaInvoiceReportSummary,
} from '../types'

export type ContaInvoiceListHit = {
  id?: number
  invoiceNo?: number
  status?: string
  invoiceDate?: string | null
  invoiceDueDate?: string | null
  customerName?: string | null
  customerId?: number
  /**
   * Conta PDF “Vår ref” (sender contact). Present on full invoice GET;
   * Conta list/search OpenAPI omits it — callers may enrich.
   * Not `customerReference` (“Deres/Din ref”).
   */
  orgReference?: string | null
  /** Conta PDF “Deres/Din ref” (customer contact) — not Our ref. */
  customerReference?: string | null
  sumNet?: number
  sumTotal?: number
  sumRemaining?: number
  invoiceCurrency?: string | null
}

export type GridContaInvoiceLink = {
  id: string
  job_id: string
  conta_invoice_id: string | null
  status: string
  /** From `job_invoices.invoice_data.orgReference` when Conta list omits it. */
  org_reference: string | null
  jobs: Array<ContaInvoiceLinkJob>
}

/** Normalize Conta / Grid Our-ref strings (`orgReference` / Vår ref). */
export function asContaOurRef(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** Keys used to match a Conta list hit against `job_invoices.conta_invoice_id`. */
export function contaInvoiceMatchKeys(hit: ContaInvoiceListHit): Array<string> {
  const keys = new Set<string>()
  if (hit.invoiceNo != null && String(hit.invoiceNo).trim() !== '') {
    keys.add(String(hit.invoiceNo).trim())
  }
  if (hit.id != null && String(hit.id).trim() !== '') {
    keys.add(String(hit.id).trim())
  }
  return [...keys]
}

export function buildContaInvoiceLinkIndex(
  links: Array<GridContaInvoiceLink>,
): Map<string, GridContaInvoiceLink> {
  const index = new Map<string, GridContaInvoiceLink>()
  for (const link of links) {
    if (!link.conta_invoice_id) continue
    const key = link.conta_invoice_id.trim()
    if (!key) continue
    // Prefer first row when historical duplicates exist.
    if (!index.has(key)) index.set(key, link)
  }
  return index
}

function findLinkForHit(
  hit: ContaInvoiceListHit,
  index: Map<string, GridContaInvoiceLink>,
): GridContaInvoiceLink | null {
  for (const key of contaInvoiceMatchKeys(hit)) {
    const found = index.get(key)
    if (found) return found
  }
  return null
}

export function joinContaInvoicesWithLinks(
  hits: Array<ContaInvoiceListHit>,
  links: Array<GridContaInvoiceLink>,
): Array<ContaInvoiceReportRow> {
  const index = buildContaInvoiceLinkIndex(links)
  return hits.map((hit) => {
    const invoiceNo =
      hit.invoiceNo != null
        ? String(hit.invoiceNo)
        : hit.id != null
          ? String(hit.id)
          : '—'
    const link = findLinkForHit(hit, index)
    const linkedJobs = link?.jobs ?? []
    return {
      row_id: `${hit.id ?? invoiceNo}-${invoiceNo}`,
      conta_invoice_id: hit.id != null ? String(hit.id) : null,
      invoice_number: invoiceNo,
      status: hit.status ?? null,
      invoice_date: hit.invoiceDate ?? null,
      due_date: hit.invoiceDueDate ?? null,
      customer_name: hit.customerName ?? null,
      customer_id: hit.customerId ?? null,
      org_reference:
        asContaOurRef(hit.orgReference) ?? link?.org_reference ?? null,
      sum_net: typeof hit.sumNet === 'number' ? hit.sumNet : null,
      sum_total: typeof hit.sumTotal === 'number' ? hit.sumTotal : null,
      sum_remaining:
        typeof hit.sumRemaining === 'number' ? hit.sumRemaining : null,
      currency: hit.invoiceCurrency ?? 'NOK',
      linked: linkedJobs.length > 0,
      linked_jobs: linkedJobs,
      grid_invoice_id: link?.id ?? null,
      grid_invoice_status: link?.status ?? null,
    }
  })
}

/**
 * Fill empty Our-ref cells from Conta full invoice GETs.
 * Conta list/search omits `orgReference` (PDF “Vår ref”); only GET by id returns it.
 */
export function applyContaOurRefEnrichment(
  rows: Array<ContaInvoiceReportRow>,
  ourRefByContaId: Map<string, string | null>,
): Array<ContaInvoiceReportRow> {
  if (ourRefByContaId.size === 0) return rows
  return rows.map((row) => {
    if (row.org_reference || !row.conta_invoice_id) return row
    const enriched = asContaOurRef(
      ourRefByContaId.get(row.conta_invoice_id) ?? null,
    )
    if (!enriched) return row
    return { ...row, org_reference: enriched }
  })
}

export function summarizeContaInvoiceRows(
  rows: Array<ContaInvoiceReportRow>,
): ContaInvoiceReportSummary {
  let linkedCount = 0
  let unlinkedCount = 0
  let linkedTotal = 0
  let unlinkedTotal = 0
  let grandTotal = 0

  for (const row of rows) {
    const amount = row.sum_total ?? 0
    grandTotal += amount
    if (row.linked) {
      linkedCount += 1
      linkedTotal += amount
    } else {
      unlinkedCount += 1
      unlinkedTotal += amount
    }
  }

  return {
    total_count: rows.length,
    linked_count: linkedCount,
    unlinked_count: unlinkedCount,
    total_amount: grandTotal,
    linked_amount: linkedTotal,
    unlinked_amount: unlinkedTotal,
  }
}
