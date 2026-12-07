/**
 * Conta invoice paid-status sync orchestration for cron / manual trigger.
 * No path aliases — safe for Vercel serverless.
 */

import { resolveContaGatewayUrls } from '../api/conta/gatewayUrls.js'
import { isContaAuthError, makeContaFetch } from './customerSyncCore.js'
import { loadContaCompanyNames, withCompanyName } from './contaCompanyNames.js'
import {
  buildContaErrorLog,
  normalizeContaCompanyResultForPersist,
  totalContaErrorCount,
} from './contaErrorLog.js'
import { syncInvoicePaidStatusForOrganization } from './invoicePaidSyncCore.js'
import type {
  ContaSyncTriggerSource,
  ScheduledJobRunStatus,
} from './contaCustomerSyncCron.js'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '../types/database.types.js'

const { prod: contaBaseUrl, sandbox: contaSandboxUrl } =
  resolveContaGatewayUrls({
    prod: process.env.VITE_CONTA_API_URL_PROD,
    sandbox: process.env.VITE_CONTA_API_URL_SANDBOX,
    fallback: process.env.VITE_CONTA_API_URL,
  })

export type ContaInvoicePaidSyncCompanyResult = {
  companyId: string
  companyName?: string | null
  checked: number
  invoicesMarkedPaid: number
  jobsMarkedPaid: number
  skipped: number
  skippedReason?: string
  errors: Array<string>
  errorEntries?: Array<{ message: string; count: number }>
}

export function deriveInvoicePaidSyncStatus(
  results: Array<ContaInvoicePaidSyncCompanyResult>,
  topLevelError?: string | null,
): ScheduledJobRunStatus {
  if (topLevelError) return 'failed'
  if (results.length === 0) return 'success'

  const allFailed = results.every(
    (r) =>
      r.errors.length > 0 &&
      r.invoicesMarkedPaid === 0 &&
      r.jobsMarkedPaid === 0 &&
      r.checked === 0 &&
      !r.skippedReason,
  )
  if (allFailed) return 'failed'

  const hasPartial = results.some(
    (r) => r.errors.length > 0 || Boolean(r.skippedReason),
  )
  if (hasPartial) return 'partial'

  return 'success'
}

export function summarizeInvoicePaidSyncResults(
  results: Array<ContaInvoicePaidSyncCompanyResult>,
): string {
  const checked = results.reduce((n, r) => n + r.checked, 0)
  const invoices = results.reduce((n, r) => n + r.invoicesMarkedPaid, 0)
  const jobs = results.reduce((n, r) => n + r.jobsMarkedPaid, 0)
  const skipped = results.reduce((n, r) => n + r.skipped, 0)
  const errors = totalContaErrorCount(results)
  return `${checked} checked, ${invoices} invoices paid, ${jobs} jobs paid, ${skipped} skipped${errors > 0 ? `, ${errors} errors` : ''}`
}

async function startJobRun(
  supabase: SupabaseClient<Database>,
  triggerSource: ContaSyncTriggerSource,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('scheduled_job_runs')
    .insert({
      job_key: 'conta_invoice_paid_sync',
      status: 'running',
      trigger_source: triggerSource,
    })
    .select('id')
    .single()

  if (error) {
    console.error('Failed to start scheduled_job_runs row:', error.message)
    return null
  }
  return data.id
}

async function finishJobRun(
  supabase: SupabaseClient<Database>,
  runId: string | null,
  status: ScheduledJobRunStatus,
  details: Record<string, unknown>,
  errorMessage?: string | null,
): Promise<void> {
  if (!runId) return

  const { error } = await supabase
    .from('scheduled_job_runs')
    .update({
      finished_at: new Date().toISOString(),
      status,
      details: details as NonNullable<Json>,
      error_message: errorMessage ?? null,
    })
    .eq('id', runId)

  if (error) {
    console.error('Failed to finish scheduled_job_runs row:', error.message)
  }
}

export type RunContaInvoicePaidSyncResult = {
  ok: boolean
  runId: string | null
  companies: number
  syncedAt: string
  status: ScheduledJobRunStatus
  results: Array<ContaInvoicePaidSyncCompanyResult>
  error?: string
}

export async function runContaInvoicePaidSyncForAllCompanies(
  supabase: SupabaseClient<Database>,
  opts?: { triggerSource?: ContaSyncTriggerSource },
): Promise<RunContaInvoicePaidSyncResult> {
  const triggerSource = opts?.triggerSource ?? 'vercel_cron'
  const syncedAt = new Date().toISOString()
  const runId = await startJobRun(supabase, triggerSource)

  const { data: companies, error: companiesError } = await supabase
    .from('company_expansions')
    .select(
      'company_id, accounting_organization_id, accounting_api_environment',
    )
    .not('accounting_organization_id', 'is', null)
    .eq('accounting_software', 'conta')

  if (companiesError) {
    const status: ScheduledJobRunStatus = 'failed'
    await finishJobRun(
      supabase,
      runId,
      status,
      { companies: 0, results: [] },
      companiesError.message,
    )
    return {
      ok: false,
      runId,
      companies: 0,
      syncedAt,
      status,
      results: [],
      error: companiesError.message,
    }
  }

  const companyIds = (companies ?? [])
    .map((row) => row.company_id)
    .filter(Boolean)
  const companyNames = await loadContaCompanyNames(supabase, companyIds)
  const results: Array<ContaInvoicePaidSyncCompanyResult> = []

  for (const row of companies ?? []) {
    const orgId = row.accounting_organization_id
    if (!orgId) continue

    const { data: apiKey, error: keyError } = await supabase.rpc(
      'get_conta_api_key_for_sync',
      { p_company_id: row.company_id },
    )
    if (keyError) {
      results.push(
        withCompanyName(
          {
            companyId: row.company_id,
            checked: 0,
            invoicesMarkedPaid: 0,
            jobsMarkedPaid: 0,
            skipped: 0,
            errors: [keyError.message],
          },
          companyNames,
        ),
      )
      continue
    }
    if (!apiKey) {
      results.push(
        withCompanyName(
          {
            companyId: row.company_id,
            checked: 0,
            invoicesMarkedPaid: 0,
            jobsMarkedPaid: 0,
            skipped: 0,
            skippedReason: 'No active Conta API key for company',
            errors: [],
          },
          companyNames,
        ),
      )
      continue
    }

    const isSandbox = row.accounting_api_environment === 'sandbox'
    const baseUrl = isSandbox ? contaSandboxUrl : contaBaseUrl

    try {
      const r = await syncInvoicePaidStatusForOrganization(
        orgId,
        makeContaFetch({ apiKey, baseUrl }),
        supabase,
      )
      results.push(
        withCompanyName(
          {
            companyId: row.company_id,
            checked: r.checked,
            invoicesMarkedPaid: r.invoicesMarkedPaid,
            jobsMarkedPaid: r.jobsMarkedPaid,
            skipped: r.skipped,
            errors: r.errors,
          },
          companyNames,
        ),
      )
    } catch (e: unknown) {
      const message =
        e instanceof Error ? e.message : 'Invoice paid sync failed'
      results.push(
        withCompanyName(
          {
            companyId: row.company_id,
            checked: 0,
            invoicesMarkedPaid: 0,
            jobsMarkedPaid: 0,
            skipped: 0,
            errors: [message],
          },
          companyNames,
        ),
      )
    }
  }

  const persistedResults = results.map(normalizeContaCompanyResultForPersist)
  const status = deriveInvoicePaidSyncStatus(persistedResults)
  const errorLog = buildContaErrorLog(persistedResults)
  const details = {
    companies: persistedResults.length,
    syncedAt,
    results: persistedResults,
    errorLog,
    summary: summarizeInvoicePaidSyncResults(persistedResults),
  }
  const firstFailed = persistedResults.find((r) =>
    r.errors.some((message) => isContaAuthError(message)),
  )
  const firstAuthError = firstFailed
    ? `${firstFailed.companyName ?? firstFailed.companyId}: ${firstFailed.errors.find((m) => isContaAuthError(m))}`
    : null
  await finishJobRun(supabase, runId, status, details, firstAuthError)

  return {
    ok: status !== 'failed',
    runId,
    companies: persistedResults.length,
    syncedAt,
    status,
    results: persistedResults,
  }
}
