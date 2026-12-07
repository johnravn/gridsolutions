// src/features/jobs/api/invoiceDraftQueries.ts
import { queryOptions } from '@tanstack/react-query'
import { supabase } from '@shared/api/supabase'
import type { Json } from '@shared/types/database.types'
import type { BookingInvoiceLine } from './invoiceQueries'

export type JobInvoiceDraftData = {
  version: 1
  basis: 'bookings' | 'offer'
  offerId?: string | null
  expandOfferLines?: boolean
  invoiceWithVat: boolean
  message: string
  ourRef: string
  theirRef: string
  lineDiscountOverrides: Record<string, number>
  editedLines: Array<BookingInvoiceLine>
  manualDescriptionLineIds?: Array<string>
}

export type JobInvoiceDraftRow = {
  id: string
  job_id: string
  company_id: string
  draft_data: JobInvoiceDraftData
  updated_by_user_id: string | null
  created_at: string
  updated_at: string
}

export function parseDraftData(raw: unknown): JobInvoiceDraftData | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Partial<JobInvoiceDraftData>
  if (data.version !== 1) return null
  if (data.basis !== 'bookings' && data.basis !== 'offer') return null
  if (typeof data.invoiceWithVat !== 'boolean') return null
  if (typeof data.message !== 'string') return null
  if (typeof data.ourRef !== 'string') return null
  if (typeof data.theirRef !== 'string') return null
  if (
    !data.lineDiscountOverrides ||
    typeof data.lineDiscountOverrides !== 'object'
  )
    return null
  if (!Array.isArray(data.editedLines)) return null
  return {
    version: 1,
    basis: data.basis,
    offerId: data.offerId ?? null,
    expandOfferLines: data.expandOfferLines === true,
    invoiceWithVat: data.invoiceWithVat,
    message: data.message,
    ourRef: data.ourRef,
    theirRef: data.theirRef,
    lineDiscountOverrides: data.lineDiscountOverrides,
    editedLines: data.editedLines,
    manualDescriptionLineIds: Array.isArray(data.manualDescriptionLineIds)
      ? data.manualDescriptionLineIds
      : undefined,
  }
}

export function jobInvoiceDraftQuery({ jobId }: { jobId: string }) {
  return queryOptions({
    queryKey: ['jobs', jobId, 'invoice-draft'] as const,
    queryFn: async (): Promise<JobInvoiceDraftRow | null> => {
      const { data, error } = await supabase
        .from('job_invoice_drafts')
        .select(
          'id, job_id, company_id, draft_data, updated_by_user_id, created_at, updated_at',
        )
        .eq('job_id', jobId)
        .maybeSingle()
      if (error) throw error
      if (!data) return null
      const draft_data = parseDraftData(data.draft_data)
      if (!draft_data) return null
      return {
        id: data.id,
        job_id: data.job_id,
        company_id: data.company_id,
        draft_data,
        updated_by_user_id: data.updated_by_user_id,
        created_at: data.created_at,
        updated_at: data.updated_at,
      }
    },
  })
}

export async function upsertJobInvoiceDraft(input: {
  jobId: string
  companyId: string
  draftData: JobInvoiceDraftData
  updatedByUserId: string | null
}): Promise<void> {
  const { error } = await supabase.from('job_invoice_drafts').upsert(
    {
      job_id: input.jobId,
      company_id: input.companyId,
      draft_data: input.draftData as unknown as NonNullable<Json>,
      updated_by_user_id: input.updatedByUserId,
    },
    { onConflict: 'job_id' },
  )
  if (error) throw error
}

export async function deleteJobInvoiceDraft(jobId: string): Promise<void> {
  const { error } = await supabase
    .from('job_invoice_drafts')
    .delete()
    .eq('job_id', jobId)
  if (error) throw error
}
