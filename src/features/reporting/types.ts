export type JobProfitabilityRow = {
  job_id: string
  job_number: string
  title: string
  customer_id: string | null
  customer_name: string | null
  /** `jobs.project_lead_user_id` when assigned. */
  project_lead_user_id: string | null
  /**
   * Display label for project lead (Jobs index rules:
   * display_name → email → "Unassigned").
   */
  project_lead_name: string
  /** Profile avatar path/URL for the lead (Jobs list pattern). */
  project_lead_avatar_url: string | null
  start_at: string | null
  end_at: string | null
  /** Job workflow status (for incompleteness: completed/invoiced/paid). */
  status: string | null
  income: number
  expenses: number
  profit: number
  margin_pct: number | null
  /** Count of confirmed Accounting lines (Reporting scope = ledger rows). */
  money_item_count: number
  /**
   * True when status is completed/invoiced/paid and there is no confirmed
   * income (empty Accounting or expenses-only).
   */
  money_incomplete: boolean
  /** True when the project lead marked Accounting as verified. */
  money_verified: boolean
  /** ISO timestamp when Accounting was verified; null if not verified. */
  money_verified_at: string | null
  /**
   * job = normal / per-job recurring occurrence.
   * combined_series = one rollup row for a Combined-mode recurring series.
   */
  accounting_scope: 'job' | 'combined_series'
  /** Set when this row is a combined series (or a per-job member). */
  recurring_job_id: string | null
}

export type CustomerProfitabilityRow = {
  customer_id: string | null
  customer_name: string | null
  income: number
  expenses: number
  profit: number
  margin_pct: number | null
  job_count: number
}

export type UtilizationRow = {
  user_id: string
  display_name: string | null
  booked_hours: number
  capacity_hours: number
  utilization_pct: number | null
}

export type MonthlyTrendRow = {
  month_key: string
  month_label: string
  income: number
  expenses: number
  profit: number
}

export type InvoicePipelineBucket =
  | 'active'
  | 'ready'
  | 'invoiced'
  | 'paid'
  | 'canceled'

export type InvoicePipelineJobRow = {
  job_id: string
  job_number: string
  title: string
  customer_name: string | null
  status: string
  bucket: InvoicePipelineBucket
  start_at: string | null
  end_at: string | null
  income: number
}

export type InvoicePipelineSummary = {
  bucket: InvoicePipelineBucket
  label: string
  job_count: number
  income: number
}

export type InvoicePipelineResult = {
  summaries: Array<InvoicePipelineSummary>
  jobs: Array<InvoicePipelineJobRow>
}

export type ContaInvoiceLinkJob = {
  id: string
  title: string
  jobnr: number | null
}

export type ContaInvoiceReportRow = {
  /** Stable row key for virtual tables (Conta id + invoice number). */
  row_id: string
  /** Conta internal invoice id when present (for deep links). */
  conta_invoice_id: string | null
  invoice_number: string
  status: string | null
  invoice_date: string | null
  due_date: string | null
  customer_name: string | null
  customer_id: number | null
  /**
   * Conta `orgReference` — PDF “Vår ref” (sender contact / Our ref).
   * Not `customerReference` (PDF “Deres/Din ref”).
   * Same field as Invoice preview & Money Conta “Org / sender ref”.
   */
  org_reference: string | null
  sum_net: number | null
  sum_total: number | null
  sum_remaining: number | null
  currency: string
  linked: boolean
  linked_jobs: Array<ContaInvoiceLinkJob>
  grid_invoice_id: string | null
  grid_invoice_status: string | null
}

export type ContaInvoiceReportSummary = {
  total_count: number
  linked_count: number
  unlinked_count: number
  total_amount: number
  linked_amount: number
  unlinked_amount: number
}

export type ContaInvoiceReportResult = {
  organization_id: string
  rows: Array<ContaInvoiceReportRow>
  summary: ContaInvoiceReportSummary
}

export type ContaInvoiceLinkFilter = 'all' | 'unlinked' | 'linked'

export type ReportSegment =
  | 'jobs'
  | 'customers'
  | 'utilization'
  | 'low-margin'
  | 'monthly'
  | 'invoice'
  | 'conta-invoices'

export type MarginThreshold = 0 | 10 | 15 | 25

export type SortDir = 'asc' | 'desc'
