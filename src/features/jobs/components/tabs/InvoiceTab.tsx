// src/features/jobs/components/tabs/InvoiceTab.tsx
import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  Button,
  Card,
  Dialog,
  Flex,
  Heading,
  Spinner,
  Text,
  Tooltip,
} from '@radix-ui/themes'
import { CheckCircle, Eye, GoogleDocs, Page, XmarkCircle } from 'iconoir-react'
import { supabase } from '@shared/api/supabase'
import { useToast } from '@shared/ui/toast/ToastProvider'
import { useCompany } from '@shared/companies/CompanyProvider'
import {
  contaClient,
  getEffectiveContaApiEnvironment,
} from '@shared/api/conta/client'
import { makeWordPresentable } from '@shared/lib/generalFunctions'
import { companyDetailQuery } from '@features/company/api/queries'
import { DialogCloseIconButton } from '@shared/ui/components/DialogCloseIconButton'
import { preventDialogCloseOnSearchableSelect } from '@shared/ui/components/SearchableSelect'
import InvoicePreview from '../invoice/InvoicePreview'
import InvoiceHistory from '../invoice/InvoiceHistory'
import LinkContaInvoiceByNumberCard from '../invoice/LinkContaInvoiceByNumberCard'
import { trackManualDescriptionEdit } from '../invoice/InvoiceDescriptionTemplateEditor'
import InvoiceSettingsCards from '../invoice/InvoiceSettingsCards'
import { jobBookingsForInvoiceQuery } from '../../api/invoiceQueries'
import {
  deleteJobInvoiceDraft,
  jobInvoiceDraftQuery,
  upsertJobInvoiceDraft,
} from '../../api/invoiceDraftQueries'
import {
  createContaInvoiceFromBookings,
  invoiceLinesHaveValidQuantities,
  markJobsInvoiced,
} from '../../api/createContaInvoice'
import {
  equipmentDiscountOverridesFromOffer,
  offerLinesToBookings,
} from '../../utils/offerLinesToBookings'
import { roundMoney } from '../../utils/invoiceMoney'
import {
  buildBookingsForInvoiceSendPayload,
  offerToBookingsForInvoice,
} from '../../utils/invoiceSendPayload'
import { calculateOfferTotalsFromStoredLines } from '../../utils/offerCalculations'
import { offerDetailQuery } from '../../api/offerQueries'
import type { JobInvoiceDraftData } from '../../api/invoiceDraftQueries'
import type {
  BookingInvoiceLine,
  BookingsForInvoice,
} from '../../api/invoiceQueries'
import type { JobDetail, JobOffer } from '../../types'

type InvoiceRecipient = { type: string; ehfRecipient?: string }
type InvoiceRecipientResult = {
  recipients: Array<InvoiceRecipient>
  requiresManualSend: boolean
  reason?: string
}
/** Return a copy of bookings with 0% VAT (for display when VAT is toggled off without refetching). */
function withZeroVat(b: BookingsForInvoice): BookingsForInvoice {
  return {
    ...b,
    equipment: b.equipment.map((l) => ({ ...l, vatPercent: 0 })),
    crew: b.crew.map((l) => ({ ...l, vatPercent: 0 })),
    transport: b.transport.map((l) => ({ ...l, vatPercent: 0 })),
    all: b.all.map((l) => ({ ...l, vatPercent: 0 })),
    totalVat: 0,
    totalWithVat: b.totalExVat,
  }
}

type PendingInvoiceAction = {
  bookingsData: BookingsForInvoice
  invoiceMessage: string
  orgReferenceOverride?: string
  theirRefOverride?: string
  lineDiscountOverrides: Record<string, number>
  invoiceWithVat?: boolean
  /** When set, job_invoices row links to the accepted offer (same as legacy offer flow). */
  offerId?: string | null
}

export default function InvoiceTab({
  jobId,
  job,
}: {
  jobId: string
  job: JobDetail
}) {
  const { companyId } = useCompany()
  const qc = useQueryClient()
  const { info, success, error: toastError } = useToast()
  const [previewOffer, setPreviewOffer] = React.useState<JobOffer | null>(null)
  const [previewBookings, setPreviewBookings] =
    React.useState<BookingsForInvoice | null>(null)
  /** When set, the preview was opened from "From accepted offer"; send uses offer mutation. */
  const [previewSourceOffer, setPreviewSourceOffer] =
    React.useState<JobOffer | null>(null)
  const [manualSendDialogOpen, setManualSendDialogOpen] = React.useState(false)
  const [manualSendReason, setManualSendReason] = React.useState('')
  const [pendingInvoiceAction, setPendingInvoiceAction] =
    React.useState<PendingInvoiceAction | null>(null)
  const [pendingInvoiceRecipients, setPendingInvoiceRecipients] =
    React.useState<Array<InvoiceRecipient> | null>(null)
  const [invoiceWithVat, setInvoiceWithVat] = React.useState(true)
  const [invoiceSendPhase, setInvoiceSendPhase] = React.useState<
    'idle' | 'sending' | 'success'
  >('idle')
  const invoiceSendInFlightRef = React.useRef(false)
  const bookingsPreviewSyncRef = React.useRef<string | null>(null)
  const [expandOfferLines, setExpandOfferLines] = React.useState(false)
  const [patternExpanded, setPatternExpanded] = React.useState(false)
  /** When set, the offer expand-lines effect overlays this draft once then clears. */
  const pendingDraftRestoreRef = React.useRef<JobInvoiceDraftData | null>(null)
  const draftAutosaveReadyRef = React.useRef(false)
  const [draftSaveStatus, setDraftSaveStatus] = React.useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle')
  const [draftRestoredNotice, setDraftRestoredNotice] = React.useState(false)

  const beginInvoiceSend = (): boolean => {
    if (invoiceSendInFlightRef.current) return false
    invoiceSendInFlightRef.current = true
    setInvoiceSendPhase('sending')
    return true
  }

  const resetInvoiceSend = () => {
    invoiceSendInFlightRef.current = false
    setInvoiceSendPhase('idle')
  }

  const closeInvoicePreview = () => {
    draftAutosaveReadyRef.current = false
    pendingDraftRestoreRef.current = null
    setDraftSaveStatus('idle')
    setDraftRestoredNotice(false)
    setPreviewOffer(null)
    setPreviewBookings(null)
    setPreviewSourceOffer(null)
    setEhfStatus(null)
    bookingsPreviewSyncRef.current = null
    setHighlightedLineIds(new Set())
    setExpandOfferLines(false)
    setPatternExpanded(false)
  }

  const closeManualSendDialog = () => {
    setManualSendDialogOpen(false)
    setPendingInvoiceAction(null)
    setPendingInvoiceRecipients(null)
    setManualSendReason('')
  }

  // Get current user ID for tracking
  const { data: authUser } = useQuery({
    queryKey: ['auth', 'user'],
    queryFn: async () => {
      const { data } = await supabase.auth.getUser()
      return data.user
    },
  })

  const { data: effectiveContaEnv } = useQuery({
    queryKey: ['conta-effective-api-environment', companyId],
    queryFn: async () => {
      try {
        return await getEffectiveContaApiEnvironment()
      } catch {
        return 'production' as const
      }
    },
    enabled: !!companyId,
    staleTime: 30_000,
  })
  const isSandboxConta = effectiveContaEnv === 'sandbox'

  // Fetch accepted offers for this job
  const { data: acceptedOffers = [], isLoading: isLoadingOffers } = useQuery({
    queryKey: ['jobs', jobId, 'invoice', 'accepted-offers'],
    queryFn: async (): Promise<Array<JobOffer>> => {
      const { data, error } = await supabase
        .from('job_offers')
        .select('*')
        .eq('job_id', jobId)
        .eq('status', 'accepted')
        .order('accepted_at', { ascending: false })

      if (error) throw error
      return data as Array<JobOffer>
    },
  })

  // Fetch bookings for invoice (only when bookings basis is selected)
  // Use a stable query key (always 25%) so toggling VAT doesn't refetch and cause dialog to glitch
  const { data: bookings, isLoading: isLoadingBookings } = useQuery({
    ...jobBookingsForInvoiceQuery({
      jobId,
      companyId: companyId ?? '',
      defaultVatPercent: 25,
    }),
    enabled: !!companyId,
  })

  const { data: invoiceDraft } = useQuery({
    ...jobInvoiceDraftQuery({ jobId }),
    enabled: !!companyId && !!jobId,
  })

  // EHF status for bookings preview (checked when preview opens)
  const [ehfStatus, setEhfStatus] = React.useState<{
    canReceive: boolean
    reason?: string
  } | null>(null)

  // Invoice preview editable fields (for bookings)
  const [invoicePreviewMessage, setInvoicePreviewMessage] = React.useState('')
  const [invoicePreviewOurRef, setInvoicePreviewOurRef] = React.useState('')
  const [invoicePreviewTheirRef, setInvoicePreviewTheirRef] = React.useState('')
  const [lineDiscountOverrides, setLineDiscountOverrides] = React.useState<
    Record<string, number>
  >({})
  const [editedInvoiceLines, setEditedInvoiceLines] = React.useState<
    Array<BookingsForInvoice['all'][0]>
  >([])
  const [manualDescriptionOverrides, setManualDescriptionOverrides] =
    React.useState<Set<string>>(new Set())
  const [highlightedLineIds, setHighlightedLineIds] = React.useState<
    ReadonlySet<string>
  >(new Set())

  // Company detail for invoice preview (sender info)
  const { data: companyDetail } = useQuery({
    ...companyDetailQuery({ companyId: companyId ?? '' }),
    enabled: !!companyId && (!!previewOffer || !!previewBookings),
  })

  // Company employees for "our ref" dropdown
  const { data: companyEmployees = [] } = useQuery({
    queryKey: ['company', companyId, 'employees-for-invoice'],
    enabled: !!companyId && !!previewBookings,
    queryFn: async () => {
      if (!companyId) return []
      const { data, error } = await supabase
        .from('company_user_profiles')
        .select('user_id, display_name')
        .eq('company_id', companyId)
        .in('role', ['employee', 'owner', 'super_user'])
        .order('display_name', { ascending: true })
      if (error) throw error
      return (Array.isArray(data) ? data : []) as Array<{
        user_id: string
        display_name: string | null
      }>
    },
  })

  // Offer detail for expanding offer line items
  const isTechnicalOffer = previewSourceOffer?.offer_type === 'technical'
  const { data: offerDetail } = useQuery({
    ...offerDetailQuery(previewSourceOffer?.id ?? ''),
    enabled: !!previewSourceOffer && isTechnicalOffer,
  })

  const acceptedOfferTotalExVat = React.useMemo(() => {
    if (!previewSourceOffer) return null
    if (offerDetail) {
      const equipment = offerDetail.groups?.flatMap((g) => g.items ?? []) ?? []
      const crew = offerDetail.crew_items ?? []
      const transport =
        offerDetail.transport_groups?.flatMap((g) => g.items ?? []) ??
        offerDetail.transport_items ??
        []
      return calculateOfferTotalsFromStoredLines(
        equipment,
        crew,
        transport,
        offerDetail.days_of_use,
        offerDetail.discount_percent,
        offerDetail.vat_percent,
      ).totalAfterDiscount
    }
    return previewSourceOffer.total_after_discount
  }, [previewSourceOffer, offerDetail])

  // When expandOfferLines toggles, rebuild bookings from offer detail
  React.useEffect(() => {
    if (!previewSourceOffer) return
    const pendingDraft = pendingDraftRestoreRef.current
    // Wait for offer detail when restoring an expanded-lines draft.
    if (pendingDraft?.expandOfferLines && expandOfferLines && !offerDetail) {
      return
    }

    if (expandOfferLines && offerDetail) {
      const expanded = offerLinesToBookings(offerDetail)
      setPreviewBookings(expanded)
      if (pendingDraft) {
        setEditedInvoiceLines(
          pendingDraft.editedLines.length > 0
            ? pendingDraft.editedLines
            : expanded.all,
        )
        setLineDiscountOverrides(pendingDraft.lineDiscountOverrides)
        setManualDescriptionOverrides(
          new Set(pendingDraft.manualDescriptionLineIds ?? []),
        )
        pendingDraftRestoreRef.current = null
      } else {
        setEditedInvoiceLines(expanded.all)
        setLineDiscountOverrides(
          equipmentDiscountOverridesFromOffer(offerDetail),
        )
        setManualDescriptionOverrides(new Set())
      }
    } else if (!expandOfferLines) {
      const totalExVat =
        acceptedOfferTotalExVat ?? previewSourceOffer.total_after_discount
      const oneLineBookings = offerToBookingsForInvoice({
        ...previewSourceOffer,
        total_after_discount: totalExVat,
        total_with_vat: roundMoney(
          totalExVat * (1 + previewSourceOffer.vat_percent / 100),
        ),
      })
      setPreviewBookings(oneLineBookings)
      if (pendingDraft) {
        setEditedInvoiceLines(
          pendingDraft.editedLines.length > 0
            ? pendingDraft.editedLines
            : oneLineBookings.all,
        )
        setLineDiscountOverrides(pendingDraft.lineDiscountOverrides)
        setManualDescriptionOverrides(
          new Set(pendingDraft.manualDescriptionLineIds ?? []),
        )
        pendingDraftRestoreRef.current = null
      } else {
        setEditedInvoiceLines(oneLineBookings.all)
        setLineDiscountOverrides({})
        setManualDescriptionOverrides(new Set())
      }
    }
  }, [
    expandOfferLines,
    offerDetail,
    previewSourceOffer,
    acceptedOfferTotalExVat,
  ])

  // Autosave one draft per job while Conta preview is open
  React.useEffect(() => {
    if (!previewBookings || !companyId || !draftAutosaveReadyRef.current) return

    setDraftSaveStatus('saving')
    const timer = window.setTimeout(() => {
      if (!draftAutosaveReadyRef.current || !previewBookings) return
      const draftData: JobInvoiceDraftData = {
        version: 1,
        basis: previewSourceOffer ? 'offer' : 'bookings',
        offerId: previewSourceOffer?.id ?? null,
        expandOfferLines,
        invoiceWithVat,
        message: invoicePreviewMessage,
        ourRef: invoicePreviewOurRef,
        theirRef: invoicePreviewTheirRef,
        lineDiscountOverrides,
        editedLines:
          editedInvoiceLines.length > 0
            ? editedInvoiceLines
            : previewBookings.all,
        manualDescriptionLineIds: Array.from(manualDescriptionOverrides),
      }
      void upsertJobInvoiceDraft({
        jobId,
        companyId,
        draftData,
        updatedByUserId: authUser?.id ?? null,
      })
        .then(() => {
          setDraftSaveStatus('saved')
          qc.invalidateQueries({ queryKey: ['jobs', jobId, 'invoice-draft'] })
        })
        .catch(() => {
          setDraftSaveStatus('error')
        })
    }, 600)

    return () => window.clearTimeout(timer)
  }, [
    previewBookings,
    previewSourceOffer,
    companyId,
    jobId,
    expandOfferLines,
    invoiceWithVat,
    invoicePreviewMessage,
    invoicePreviewOurRef,
    invoicePreviewTheirRef,
    lineDiscountOverrides,
    editedInvoiceLines,
    manualDescriptionOverrides,
    authUser?.id,
    qc,
  ])

  // Customer contacts for "their ref" dropdown
  const { data: customerContacts = [] } = useQuery({
    queryKey: ['customer', job.customer_id, 'contacts'],
    enabled: !!job.customer_id && !!previewBookings,
    queryFn: async () => {
      if (!job.customer_id) return []
      const { data, error } = await supabase
        .from('contacts')
        .select('id, name')
        .eq('customer_id', job.customer_id)
        .order('name', { ascending: true })
      if (error) throw error
      return (Array.isArray(data) ? data : []) as Array<{
        id: string
        name: string
      }>
    },
  })

  // Sync preview from query only when in bookings mode (not from offer)
  React.useEffect(() => {
    if (previewSourceOffer || !previewBookings || !bookings?.all.length) {
      return
    }
    const signature = bookings.all.map((l) => l.id).join('|')
    if (bookingsPreviewSyncRef.current === signature) return
    bookingsPreviewSyncRef.current = signature
    setPreviewBookings(bookings)
    setEditedInvoiceLines(bookings.all)
    setLineDiscountOverrides(bookings.equipmentDiscountOverrides ?? {})
  }, [bookings, previewSourceOffer, previewBookings])

  // Get accounting config and invoice defaults from company_expansions
  const { data: accountingConfig } = useQuery({
    queryKey: ['company', companyId, 'accounting-config'],
    queryFn: async () => {
      if (!companyId) return null
      const { data, error } = await supabase
        .from('company_expansions')
        .select(
          'accounting_organization_id, accounting_software, default_invoice_days_until_due',
        )
        .eq('company_id', companyId)
        .maybeSingle()

      if (error) throw error
      return data as {
        accounting_organization_id: string | null
        accounting_software: string | null
        default_invoice_days_until_due: number | null
      } | null
    },
    enabled: !!companyId,
  })

  const getDaysUntilDue = (): number => {
    const positiveDays = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null
    return (
      positiveDays(job.customer?.conta_days_until_payment_reminder) ??
      positiveDays(accountingConfig?.default_invoice_days_until_due) ??
      14
    )
  }

  const canSendInvoice =
    job.customer != null && job.customer.conta_customer_id != null

  const resolveInvoiceRecipients = async (
    customer: JobDetail['customer'],
  ): Promise<InvoiceRecipientResult> => {
    const rawVatNumber = customer?.vat_number?.trim() || ''
    const vatNumber = rawVatNumber.replace(/\D/g, '')
    if (!vatNumber) {
      return {
        recipients: [{ type: 'DO_NOT_DELIVER' }],
        requiresManualSend: true,
        reason:
          'Customer organization number is missing, so EHF cannot be used.',
      }
    }
    if (!isValidNorwegianOrgNumber(vatNumber)) {
      return {
        recipients: [{ type: 'DO_NOT_DELIVER' }],
        requiresManualSend: true,
        reason:
          'Customer organization number is invalid, so EHF cannot be used.',
      }
    }
    try {
      const recipientInfo = (await contaClient.get(
        `/invoice/conta-ehf/recipients/${vatNumber}`,
      )) as { canReceiveInvoices?: boolean; inputValid?: boolean }
      if (!recipientInfo.canReceiveInvoices) {
        return {
          recipients: [{ type: 'DO_NOT_DELIVER' }],
          requiresManualSend: true,
          reason: 'Customer cannot receive invoices via EHF.',
        }
      }
      return {
        recipients: [{ type: 'EHF', ehfRecipient: vatNumber }],
        requiresManualSend: false,
      }
    } catch (error) {
      return {
        recipients: [{ type: 'DO_NOT_DELIVER' }],
        requiresManualSend: true,
        reason: 'Could not verify if the customer can receive EHF.',
      }
    }
  }

  const isValidNorwegianOrgNumber = (orgNo: string) => {
    if (!/^\d{9}$/.test(orgNo)) return false
    const weights = [3, 2, 7, 6, 5, 4, 3, 2]
    const digits = orgNo.split('').map((d) => Number(d))
    const sum = weights.reduce(
      (acc, weight, idx) => acc + weight * digits[idx],
      0,
    )
    const remainder = sum % 11
    const checkDigit = remainder === 0 ? 0 : 11 - remainder
    if (checkDigit === 11) return false
    return checkDigit === digits[8]
  }

  const getEhfOrderReference = () => {
    if (job.jobnr) return String(job.jobnr)
    return String(jobId)
  }

  const getDefaultPersonalMessage = (details: {
    type: 'offer' | 'bookings'
    offerTitle?: string
    bookingsCount?: number
  }) => {
    const jobLabel = job.title?.trim() || 'Job'
    if (details.type === 'offer') {
      return `Job: ${jobLabel}\n`
    }
    const lineCount = details.bookingsCount ?? 0
    return `Job: ${jobLabel}\nInvoice based on bookings (${lineCount} line${lineCount !== 1 ? 's' : ''})`
  }

  const getProjectLeadReference = () =>
    job.project_lead?.display_name || job.project_lead?.email || undefined

  const getCustomerContactReference = () =>
    job.customer_contact?.name || undefined

  const getJobReferenceLabel = () => {
    if (job.jobnr) return `Job #${String(job.jobnr).padStart(6, '0')}`
    return `Job #${jobId}`
  }

  const getOrgReference = () => {
    const parts = [getJobReferenceLabel()]
    const projectLead = getProjectLeadReference()
    if (projectLead) parts.push(projectLead)
    return parts.join(' · ')
  }

  const downloadContaInvoicePdf = async (
    organizationId: string,
    invoiceResponse: any,
  ) => {
    const invoiceFileId =
      invoiceResponse?.invoiceFileId || invoiceResponse?.attachmentFileId
    if (!invoiceFileId) {
      toastError(
        'PDF Not Available',
        'Conta did not return a file reference for this invoice.',
      )
      return
    }
    try {
      const fileInfo = (await contaClient.get(
        `/invoice/organizations/${organizationId}/files/${invoiceFileId}`,
      )) as { fileUrl?: string }
      if (!fileInfo.fileUrl) {
        toastError(
          'PDF Not Available',
          'Conta did not return a download link for this invoice.',
        )
        return
      }
      window.open(fileInfo.fileUrl, '_blank', 'noopener')
    } catch (error: any) {
      toastError(
        'PDF Download Failed',
        error?.message || 'Failed to download invoice PDF from Conta.',
      )
    }
  }

  const ensureContaBankAccount = async (organizationId: string) => {
    try {
      const accounts = (await contaClient.get(
        `/invoice/organizations/${organizationId}/bank-accounts`,
      )) as Array<{ id?: number }>
      if (!Array.isArray(accounts) || accounts.length === 0) {
        info(
          'Missing Bank Account',
          'Conta requires a bank account on the organization before invoices can be created.',
        )
        return false
      }
      return true
    } catch (error: any) {
      toastError(
        'Bank Account Check Failed',
        error?.message || 'Could not verify Conta bank account.',
      )
      return false
    }
  }

  const getContaCustomerId = (): number => {
    const id = job.customer?.conta_customer_id
    if (id == null) {
      throw new Error(
        'Customer must be linked to Conta before sending invoices. Sync the customer with Conta in the customer settings, or use the Conta check dialog to link or create the customer in Conta.',
      )
    }
    return id
  }

  // Create invoice mutation for bookings basis (also used for "from accepted offer" preview lines)
  const createInvoiceFromBookingsMutation = useMutation({
    mutationFn: async ({
      bookingsData,
      organizationId,
      invoiceRecipients,
      downloadPdfAfterCreate: _downloadPdfAfterCreate,
      invoiceMessage,
      orgReferenceOverride,
      theirRefOverride,
      lineDiscountOverrides: lineDiscountOverridesParam = {},
      invoiceWithVat: includeVat = true,
      offerId = null,
    }: {
      bookingsData: BookingsForInvoice
      organizationId: string
      invoiceRecipients: Array<InvoiceRecipient>
      downloadPdfAfterCreate?: boolean
      invoiceMessage?: string
      orgReferenceOverride?: string
      theirRefOverride?: string
      lineDiscountOverrides?: Record<string, number>
      invoiceWithVat?: boolean
      offerId?: string | null
    }) => {
      const contaCustomerId = getContaCustomerId()
      const daysUntilDue = getDaysUntilDue()
      const shouldSendEhf =
        invoiceRecipients[0] && invoiceRecipients[0].type === 'EHF'
      const orgRef = orgReferenceOverride?.trim()
        ? orgReferenceOverride.trim()
        : getOrgReference()
      const theirRef =
        theirRefOverride?.trim() ?? getCustomerContactReference() ?? ''

      return createContaInvoiceFromBookings({
        primaryJobId: jobId,
        linkedJobIds: [jobId],
        jobTitle: job.title,
        jobnr: job.jobnr,
        contaCustomerId,
        bookingsData,
        organizationId,
        invoiceRecipients,
        invoiceMessage:
          invoiceMessage?.trim() ||
          (offerId
            ? getDefaultPersonalMessage({ type: 'offer' })
            : getDefaultPersonalMessage({
                type: 'bookings',
                bookingsCount: bookingsData.all.length,
              })),
        orgReference: orgRef,
        customerReference: theirRef || undefined,
        ehfOrderReference: shouldSendEhf ? getEhfOrderReference() : undefined,
        lineDiscountOverrides: lineDiscountOverridesParam,
        invoiceWithVat: includeVat,
        offerId,
        createdByUserId: authUser?.id ?? null,
        daysUntilDue,
        linkedJobMeta: [{ id: jobId, title: job.title, jobnr: job.jobnr }],
      })
    },
    onSuccess: async (data, variables) => {
      setInvoiceSendPhase('success')
      success(
        'Invoice sent successfully',
        isSandboxConta
          ? 'The invoice was created and sent through Conta sandbox.'
          : 'The invoice was created and sent through Conta.',
      )

      try {
        await deleteJobInvoiceDraft(jobId)
        qc.invalidateQueries({ queryKey: ['jobs', jobId, 'invoice-draft'] })
      } catch {
        // Draft cleanup is best-effort; Conta invoice already succeeded.
      }

      // Update job status to 'invoiced' if not already
      await markJobsInvoiced([jobId])
      qc.setQueryData<JobDetail | null>(['jobs-detail', jobId], (old) =>
        old && old.status !== 'paid' ? { ...old, status: 'invoiced' } : old,
      )
      qc.invalidateQueries({ queryKey: ['jobs-detail', jobId] })
      if (companyId) {
        qc.invalidateQueries({
          queryKey: ['company', companyId, 'jobs-index'],
        })
        qc.invalidateQueries({
          queryKey: ['company', companyId, 'jobs-index-page'],
        })
      }

      // Refresh bookings and invoice history
      qc.invalidateQueries({
        queryKey: ['jobs', jobId, 'invoice', 'bookings'],
      })
      qc.invalidateQueries({
        queryKey: ['jobs', jobId, 'invoices'],
      })
      if (variables.offerId) {
        qc.invalidateQueries({
          queryKey: ['jobs', jobId, 'invoice', 'accepted-offers'],
        })
      }

      if (variables.downloadPdfAfterCreate) {
        await downloadContaInvoicePdf(variables.organizationId, data.response)
      }

      window.setTimeout(() => {
        closeInvoicePreview()
        closeManualSendDialog()
        resetInvoiceSend()
      }, 1500)
    },
    onError: (err: any) => {
      resetInvoiceSend()
      toastError(
        'Failed to Create Invoice',
        err?.message ||
          'An error occurred while creating the invoice. Please try again.',
      )
    },
  })

  const isSendingInvoice =
    invoiceSendPhase !== 'idle' || createInvoiceFromBookingsMutation.isPending

  const openManualSendDialog = (
    action: PendingInvoiceAction,
    recipients: Array<InvoiceRecipient>,
    reason?: string,
  ) => {
    setPendingInvoiceAction(action)
    setPendingInvoiceRecipients(recipients)
    setManualSendReason(reason || 'Customer cannot receive EHF.')
    setManualSendDialogOpen(true)
  }

  const confirmManualSend = () => {
    if (!pendingInvoiceAction || !pendingInvoiceRecipients) {
      closeManualSendDialog()
      return
    }
    if (!accountingConfig?.accounting_organization_id) {
      closeManualSendDialog()
      return
    }
    if (!beginInvoiceSend()) return
    const organizationId = accountingConfig.accounting_organization_id
    const a = pendingInvoiceAction
    createInvoiceFromBookingsMutation.mutate({
      bookingsData: a.bookingsData,
      organizationId,
      invoiceRecipients: pendingInvoiceRecipients,
      downloadPdfAfterCreate: true,
      invoiceMessage: a.invoiceMessage,
      orgReferenceOverride: a.orgReferenceOverride,
      theirRefOverride:
        a.theirRefOverride ?? job.customer_contact?.name?.trim(),
      lineDiscountOverrides: a.lineDiscountOverrides,
      invoiceWithVat: a.invoiceWithVat ?? true,
      offerId: a.offerId ?? null,
    })
  }

  /** Open the unified invoice preview from an accepted offer (one line = offer total). */
  const openInvoicePreviewFromOffer = async (offer: JobOffer) => {
    if (!accountingConfig?.accounting_organization_id) {
      info(
        'Accounting Integration Required',
        'Please configure your accounting software organization ID in Company settings before creating invoices.',
      )
      return
    }

    if (accountingConfig.accounting_software !== 'conta') {
      info(
        'Accounting Software Not Supported',
        'Currently only Conta accounting software is supported for invoice creation.',
      )
      return
    }

    if (!canSendInvoice) {
      info(
        'Customer Not Linked to Conta',
        'The customer must be linked to Conta with Conta customer data before sending invoices. Sync or link the customer in customer settings, or use the Conta check dialog.',
      )
      return
    }

    const recipientResult = await resolveInvoiceRecipients(job.customer)
    setEhfStatus({
      canReceive: !recipientResult.requiresManualSend,
      reason: recipientResult.reason,
    })
    const oneLineBookings = offerToBookingsForInvoice(offer)
    setPreviewSourceOffer(offer)
    setPreviewOffer(null)
    setPreviewBookings(oneLineBookings)
    const jobLabel = job.title?.trim() || 'Job'
    setInvoicePreviewMessage(`Job: ${jobLabel}`)
    setInvoicePreviewOurRef(
      job.project_lead?.display_name || job.project_lead?.email || '',
    )
    setInvoicePreviewTheirRef(job.customer_contact?.name?.trim() || '')
    setLineDiscountOverrides({})
    setEditedInvoiceLines(oneLineBookings.all)
    setInvoiceWithVat(true)
    setExpandOfferLines(false)
    setManualDescriptionOverrides(new Set())
    setDraftRestoredNotice(false)

    const draft = invoiceDraft?.draft_data
    if (
      draft &&
      draft.basis === 'offer' &&
      (draft.offerId ?? null) === offer.id
    ) {
      pendingDraftRestoreRef.current = draft
      setInvoicePreviewMessage(draft.message)
      setInvoicePreviewOurRef(draft.ourRef)
      setInvoicePreviewTheirRef(draft.theirRef)
      setInvoiceWithVat(draft.invoiceWithVat)
      setExpandOfferLines(draft.expandOfferLines === true)
      setDraftRestoredNotice(true)
      if (!draft.expandOfferLines) {
        setLineDiscountOverrides(draft.lineDiscountOverrides)
        setEditedInvoiceLines(
          draft.editedLines.length > 0
            ? draft.editedLines
            : oneLineBookings.all,
        )
        setManualDescriptionOverrides(
          new Set(draft.manualDescriptionLineIds ?? []),
        )
        pendingDraftRestoreRef.current = null
      }
    }
    draftAutosaveReadyRef.current = true
    setDraftSaveStatus(invoiceDraft ? 'saved' : 'idle')
  }

  const handleCreateInvoiceFromOffer = async () => {
    const offer = acceptedOffers[0]
    if (!offer) return
    await openInvoicePreviewFromOffer(offer)
  }

  const handleCreateInvoiceFromBookings = async () => {
    if (!bookings || bookings.all.length === 0) {
      info('No Bookings', 'There are no bookings available to invoice.')
      return
    }

    if (!accountingConfig?.accounting_organization_id) {
      info(
        'Accounting Integration Required',
        'Please configure your accounting software organization ID in Company settings before creating invoices.',
      )
      return
    }

    if (accountingConfig.accounting_software !== 'conta') {
      info(
        'Accounting Software Not Supported',
        'Currently only Conta accounting software is supported for invoice creation.',
      )
      return
    }

    if (!canSendInvoice) {
      info(
        'Customer Not Linked to Conta',
        'The customer must be linked to Conta with Conta customer data before sending invoices. Sync or link the customer in customer settings, or use the Conta check dialog.',
      )
      return
    }

    // Check EHF status before opening preview
    const recipientResult = await resolveInvoiceRecipients(job.customer)
    setEhfStatus({
      canReceive: !recipientResult.requiresManualSend,
      reason: recipientResult.reason,
    })
    setPreviewSourceOffer(null)
    setPreviewBookings(bookings)
    // Default message: job name and start/end date (no internal job numbers)
    const jobLabel = job.title?.trim() || 'Job'
    const startFmt = job.start_at
      ? new Date(job.start_at).toLocaleDateString('nb-NO', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : ''
    const endFmt = job.end_at
      ? new Date(job.end_at).toLocaleDateString('nb-NO', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : ''
    const datesPart = startFmt && endFmt ? `, ${startFmt} - ${endFmt}` : ''
    setInvoicePreviewMessage(`Job: ${jobLabel}${datesPart}`)
    setInvoicePreviewOurRef(
      job.project_lead?.display_name || job.project_lead?.email || '',
    )
    setInvoicePreviewTheirRef(job.customer_contact?.name?.trim() || '')
    setLineDiscountOverrides(bookings.equipmentDiscountOverrides ?? {})
    setEditedInvoiceLines(bookings.all)
    setInvoiceWithVat(true)
    setExpandOfferLines(false)
    setManualDescriptionOverrides(new Set())
    setDraftRestoredNotice(false)

    const draft = invoiceDraft?.draft_data
    if (draft && draft.basis === 'bookings') {
      setInvoicePreviewMessage(draft.message)
      setInvoicePreviewOurRef(draft.ourRef)
      setInvoicePreviewTheirRef(draft.theirRef)
      setInvoiceWithVat(draft.invoiceWithVat)
      setLineDiscountOverrides(draft.lineDiscountOverrides)
      setEditedInvoiceLines(
        draft.editedLines.length > 0 ? draft.editedLines : bookings.all,
      )
      setManualDescriptionOverrides(
        new Set(draft.manualDescriptionLineIds ?? []),
      )
      setDraftRestoredNotice(true)
    }
    draftAutosaveReadyRef.current = true
    setDraftSaveStatus(invoiceDraft ? 'saved' : 'idle')
  }

  const handleResumeInvoiceDraft = async () => {
    const draft = invoiceDraft?.draft_data
    if (!draft) return
    if (draft.basis === 'offer') {
      const offer =
        acceptedOffers.find((o) => o.id === (draft.offerId ?? null)) ??
        acceptedOffers[0]
      if (!offer) {
        info(
          'Draft offer unavailable',
          'The saved draft was based on an accepted offer that is no longer available. Open From bookings instead, or create a new draft.',
        )
        return
      }
      await openInvoicePreviewFromOffer(offer)
      return
    }
    await handleCreateInvoiceFromBookings()
  }

  const handleDiscardInvoiceDraft = async () => {
    try {
      await deleteJobInvoiceDraft(jobId)
      await qc.invalidateQueries({ queryKey: ['jobs', jobId, 'invoice-draft'] })
      success(
        'Draft discarded',
        'The saved invoice draft for this job was removed.',
      )
    } catch (e) {
      toastError(
        'Could not discard draft',
        e instanceof Error ? e.message : 'Unknown error',
      )
    }
  }

  const handleAddInvoiceLine = () => {
    const newLine: BookingInvoiceLine = {
      id: `custom-${crypto.randomUUID()}`,
      type: 'equipment',
      description: 'New line',
      quantity: 1,
      unitPrice: 0,
      totalPrice: 0,
      vatPercent: 25,
      timePeriodId: '',
      timePeriodTitle: null,
      startAt: '',
      endAt: '',
    }
    setEditedInvoiceLines((prev) => [...prev, newLine])
  }

  const handleRemoveInvoiceLine = (lineId: string) => {
    setEditedInvoiceLines((prev) => prev.filter((l) => l.id !== lineId))
  }

  const handleLineChange = (
    lineId: string,
    updates: {
      description?: string
      unitPrice?: number
      quantity?: number
    },
  ) => {
    if (updates.description !== undefined)
      setManualDescriptionOverrides((prev) =>
        trackManualDescriptionEdit(prev, lineId),
      )
    setEditedInvoiceLines((prev) => {
      const base = prev.length > 0 ? prev : (previewBookings?.all ?? [])
      const idx = base.findIndex((l) => l.id === lineId)
      if (idx < 0) return prev
      const line = { ...base[idx] }
      if (updates.description !== undefined)
        line.description = updates.description
      if (updates.unitPrice !== undefined) line.unitPrice = updates.unitPrice
      if (updates.quantity !== undefined) line.quantity = updates.quantity
      if (updates.unitPrice !== undefined || updates.quantity !== undefined) {
        line.totalPrice = roundMoney(line.unitPrice * line.quantity)
      }
      const next = [...base]
      next[idx] = line
      return next
    })
  }

  const createInvoiceFromBookingsWithMessage = async (
    sourceBookings: BookingsForInvoice,
    editedLines: Array<BookingInvoiceLine>,
    lineDiscountOverridesParam: Record<string, number>,
    message: string,
    orgReferenceOverride?: string,
    theirRefOverride?: string,
    invoiceWithVatParam: boolean = true,
    offerId: string | null = null,
  ): Promise<void> => {
    const linesToSend =
      editedLines.length > 0 ? editedLines : sourceBookings.all
    if (!invoiceLinesHaveValidQuantities(linesToSend)) {
      info(
        'Quantity required',
        'Enter a quantity for every line before sending.',
      )
      return
    }
    if (!beginInvoiceSend()) return
    if (!accountingConfig?.accounting_organization_id) {
      resetInvoiceSend()
      return
    }
    const hasBankAccount = await ensureContaBankAccount(
      accountingConfig.accounting_organization_id,
    )
    if (!hasBankAccount) {
      resetInvoiceSend()
      return
    }

    const bookingsData = buildBookingsForInvoiceSendPayload(
      sourceBookings,
      editedLines,
      lineDiscountOverridesParam,
      invoiceWithVatParam,
    )

    const recipientResult = await resolveInvoiceRecipients(job.customer)
    if (recipientResult.requiresManualSend) {
      resetInvoiceSend()
      openManualSendDialog(
        {
          bookingsData,
          invoiceMessage: message,
          orgReferenceOverride,
          theirRefOverride,
          lineDiscountOverrides: lineDiscountOverridesParam,
          invoiceWithVat: invoiceWithVatParam,
          offerId,
        },
        recipientResult.recipients,
        recipientResult.reason,
      )
      return
    }

    createInvoiceFromBookingsMutation.mutate({
      bookingsData,
      organizationId: accountingConfig.accounting_organization_id,
      invoiceRecipients: recipientResult.recipients,
      invoiceMessage: message,
      orgReferenceOverride,
      theirRefOverride,
      lineDiscountOverrides: lineDiscountOverridesParam,
      invoiceWithVat: invoiceWithVatParam,
      offerId,
    })
  }

  // Display version of preview bookings: when VAT is off, show zero-VAT totals without refetching
  const displayBookings = React.useMemo(() => {
    if (!previewBookings) return null
    if (invoiceWithVat) return previewBookings
    return withZeroVat(previewBookings)
  }, [previewBookings, invoiceWithVat])

  // Check if job has been invoiced (status is 'invoiced' or 'paid')
  const isInvoiced = job.status === 'invoiced' || job.status === 'paid'
  const isCompleted = job.status === 'completed'
  const isRecurringMember = Boolean(job.recurring_job_id)

  const hasAcceptedOffers = acceptedOffers.length > 0

  const isLoading = isLoadingOffers || isLoadingBookings

  if (isLoading) {
    return (
      <Box style={{ overflowX: 'hidden', maxWidth: '100%' }}>
        <Heading size="3" mb="3">
          Invoice
        </Heading>
        <Text>Loading invoice data...</Text>
      </Box>
    )
  }

  const fromOfferButton = (
    <Tooltip
      content={
        !hasAcceptedOffers
          ? 'No accepted offers. Accept an offer first.'
          : !canSendInvoice
            ? 'Customer must be linked to Conta before sending invoices.'
            : undefined
      }
    >
      <span style={{ display: 'inline-block' }}>
        <Button
          size="3"
          variant="soft"
          onClick={handleCreateInvoiceFromOffer}
          disabled={!hasAcceptedOffers || !canSendInvoice || isSendingInvoice}
        >
          <Eye width={16} height={16} />
          From accepted offer
        </Button>
      </span>
    </Tooltip>
  )

  const fromBookingsButton = (
    <Tooltip
      content={
        !bookings?.all.length
          ? 'No bookings on this job. Add equipment, crew or transport first.'
          : !canSendInvoice
            ? 'Customer must be linked to Conta before sending invoices.'
            : undefined
      }
    >
      <span style={{ display: 'inline-block' }}>
        <Button
          size="3"
          variant={isRecurringMember ? 'solid' : 'soft'}
          onClick={() => handleCreateInvoiceFromBookings()}
          disabled={
            !bookings?.all.length || !canSendInvoice || isSendingInvoice
          }
        >
          <Eye width={16} height={16} />
          From bookings
        </Button>
      </span>
    </Tooltip>
  )

  return (
    <Box style={{ overflowX: 'hidden', maxWidth: '100%' }}>
      <Flex justify="between" align="center" mb="4">
        <Heading size="3">Invoice</Heading>
      </Flex>

      <Card mb="4">
        <Flex justify="between" align="center">
          <Box>
            <Heading size="4" mb="1">
              Job invoice status
            </Heading>
            <Text size="2" color="gray">
              Current status: {makeWordPresentable(job.status)}
            </Text>
          </Box>
          <Box>
            {isInvoiced ? (
              <Flex align="center" gap="2">
                <CheckCircle width={24} height={24} color="var(--green-9)" />
                <Text size="3" weight="medium" color="green">
                  {job.status === 'paid' ? 'Paid' : 'Invoiced'}
                </Text>
              </Flex>
            ) : (
              <Flex align="center" gap="2">
                <XmarkCircle width={24} height={24} color="var(--orange-9)" />
                <Text size="3" weight="medium" color="orange">
                  Not invoiced
                </Text>
              </Flex>
            )}
          </Box>
        </Flex>
        {!isInvoiced && isCompleted && (
          <Box
            mt="3"
            p="3"
            style={{
              background: 'var(--orange-a2)',
              borderRadius: 8,
              border: '1px solid var(--orange-a6)',
            }}
          >
            <Text size="2" color="gray">
              This job is completed and ready to be invoiced.
            </Text>
          </Box>
        )}
      </Card>

      <Card mb="4">
        <Heading size="4" mb="2">
          Create invoice
        </Heading>
        <Text size="2" color="gray" mb="3">
          {isRecurringMember
            ? 'This job is part of a recurring series. Invoice from bookings on this job (one line per booking), or optionally from an accepted offer.'
            : 'Choose to invoice from the accepted offer (one line with the offer total) or from bookings on the job (one line per booking).'}
        </Text>
        {invoiceDraft?.draft_data && !previewBookings && !previewOffer ? (
          <Box
            mb="3"
            p="3"
            style={{
              borderRadius: 8,
              background: 'var(--blue-a2)',
              border: '1px solid var(--blue-a6)',
            }}
          >
            <Flex
              direction={{ initial: 'column', sm: 'row' }}
              align={{ sm: 'center' }}
              justify="between"
              gap="3"
              wrap="wrap"
            >
              <Flex gap="2" align="start" style={{ minWidth: 0 }}>
                <Page
                  width={16}
                  height={16}
                  color="var(--blue-9)"
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
                <Box style={{ minWidth: 0 }}>
                  <Text size="2" weight="medium" as="div">
                    Draft saved
                  </Text>
                  <Text size="1" color="gray" as="div">
                    {invoiceDraft.draft_data.basis === 'offer'
                      ? 'From accepted offer'
                      : 'From bookings'}
                    {' · '}
                    Last saved{' '}
                    {new Date(invoiceDraft.updated_at).toLocaleString('nb-NO', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    . Resume restores your message, refs, lines, and discounts.
                  </Text>
                </Box>
              </Flex>
              <Flex gap="2" wrap="wrap">
                <Button
                  size="2"
                  onClick={() => {
                    void handleResumeInvoiceDraft()
                  }}
                  disabled={!canSendInvoice || isSendingInvoice}
                >
                  Resume draft
                </Button>
                <Button
                  size="2"
                  variant="soft"
                  color="gray"
                  onClick={() => {
                    void handleDiscardInvoiceDraft()
                  }}
                  disabled={isSendingInvoice}
                >
                  Discard
                </Button>
              </Flex>
            </Flex>
          </Box>
        ) : null}
        <Flex gap="3" wrap="wrap">
          {isRecurringMember ? (
            <>
              {fromBookingsButton}
              {fromOfferButton}
            </>
          ) : (
            <>
              {fromOfferButton}
              {fromBookingsButton}
            </>
          )}
        </Flex>
      </Card>

      <LinkContaInvoiceByNumberCard
        jobId={jobId}
        jobTitle={job.title}
        jobnr={job.jobnr}
        organizationId={accountingConfig?.accounting_organization_id ?? null}
      />

      <Box mb="4">
        <InvoiceHistory jobId={jobId} />
      </Box>

      {/* Test Mode Indicator */}
      {isSandboxConta && (
        <Card
          mt="4"
          style={{
            background: 'var(--yellow-a2)',
            border: '1px solid var(--yellow-a6)',
          }}
        >
          <Flex gap="2" align="center">
            <Text size="2" weight="bold" color="yellow">
              Sandbox Conta
            </Text>
            <Text size="2" color="gray">
              Invoices are sent to the Conta sandbox (same environment as the
              Conta API client). They do not appear in your production
              accounting system.
            </Text>
          </Flex>
        </Card>
      )}

      {/* Invoice Preview Dialog */}
      <Dialog.Root
        open={!!previewOffer || !!previewBookings}
        onOpenChange={(open) => {
          if (!open && isSendingInvoice) return
          if (!open) {
            closeInvoicePreview()
          }
        }}
      >
        <Dialog.Content
          size="4"
          style={{ maxWidth: '800px' }}
          onPointerDownOutside={(event) => {
            if (isSendingInvoice) {
              event.preventDefault()
              return
            }
            preventDialogCloseOnSearchableSelect(event)
          }}
          onInteractOutside={(event) => {
            if (isSendingInvoice) {
              event.preventDefault()
              return
            }
            preventDialogCloseOnSearchableSelect(event)
          }}
        >
          <Box style={{ position: 'relative' }}>
            {isSendingInvoice && (
              <Box
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                  zIndex: 10,
                  borderRadius: 8,
                  background:
                    'color-mix(in srgb, var(--color-panel-solid) 92%, transparent)',
                }}
              >
                {invoiceSendPhase === 'success' ? (
                  <Flex
                    className="motion-success-enter"
                    direction="column"
                    align="center"
                    gap="3"
                  >
                    <CheckCircle
                      width={40}
                      height={40}
                      color="var(--green-9)"
                    />
                    <Text size="3" weight="medium" color="green">
                      Invoice sent successfully
                    </Text>
                    <Text size="2" color="gray" align="center">
                      Conta confirmed the invoice was created.
                    </Text>
                  </Flex>
                ) : (
                  <>
                    <Spinner size="3" />
                    <Text size="3" weight="medium">
                      Sending invoice…
                    </Text>
                    <Text size="2" color="gray" align="center">
                      Waiting for confirmation from Conta. Please do not close
                      this window.
                    </Text>
                  </>
                )}
              </Box>
            )}
            <Flex justify="between" align="start" gap="3">
              <Box style={{ minWidth: 0 }}>
                <Dialog.Title>Invoice Preview</Dialog.Title>
                <Dialog.Description size="2" color="gray" mb="2">
                  Review the invoice details before creating it in your
                  accounting software.
                </Dialog.Description>
                {previewBookings ? (
                  <Text
                    size="1"
                    color={draftSaveStatus === 'error' ? 'red' : 'gray'}
                    mb="4"
                    as="p"
                  >
                    {draftSaveStatus === 'saving'
                      ? 'Saving draft…'
                      : draftSaveStatus === 'error'
                        ? 'Draft could not be saved. Your edits stay in this window until you close it.'
                        : draftSaveStatus === 'saved'
                          ? draftRestoredNotice
                            ? 'Draft restored · auto-saves while this preview is open'
                            : 'Draft saved · one draft per job'
                          : draftRestoredNotice
                            ? 'Draft restored · changes will auto-save'
                            : 'Edits auto-save as a draft for this job'}
                  </Text>
                ) : (
                  <Box mb="4" />
                )}
              </Box>
              <DialogCloseIconButton disabled={isSendingInvoice} />
            </Flex>

            {previewOffer && (
              <InvoicePreview
                basis="offer"
                offer={previewOffer}
                customerName={job.customer?.name || 'Unknown Customer'}
                daysUntilDue={getDaysUntilDue()}
              />
            )}

            {previewBookings && displayBookings && (
              <>
                {ehfStatus !== null && (
                  <Box
                    mb="4"
                    p="3"
                    style={{
                      borderRadius: 8,
                      background: ehfStatus.canReceive
                        ? 'var(--green-a2)'
                        : 'var(--orange-a2)',
                      border: `1px solid ${ehfStatus.canReceive ? 'var(--green-a6)' : 'var(--orange-a6)'}`,
                    }}
                  >
                    <Text
                      size="2"
                      weight="medium"
                      color={ehfStatus.canReceive ? 'green' : 'orange'}
                    >
                      {ehfStatus.canReceive
                        ? '✓ Customer can receive EHF invoices'
                        : 'EHF not available'}
                    </Text>
                    {ehfStatus.reason && (
                      <Text size="2" color="gray" as="p" mt="1">
                        {ehfStatus.reason}
                      </Text>
                    )}
                    {!ehfStatus.canReceive ? (
                      <Text size="2" color="gray" as="p" mt="2">
                        When you click Send invoice, you will be asked to
                        confirm creating the invoice in Conta and downloading
                        the PDF so you can send it to the customer yourself.
                      </Text>
                    ) : null}
                  </Box>
                )}
                <InvoiceSettingsCards
                  patternExpanded={patternExpanded}
                  onPatternExpandedChange={setPatternExpanded}
                  companyId={companyId}
                  lines={
                    editedInvoiceLines.length > 0
                      ? editedInvoiceLines
                      : displayBookings.all
                  }
                  manualOverrides={manualDescriptionOverrides}
                  onApplyDescriptionTemplate={(updated) =>
                    setEditedInvoiceLines(updated)
                  }
                  onHighlightChange={setHighlightedLineIds}
                  offerLinesEnabled={!!previewSourceOffer && isTechnicalOffer}
                  expandOfferLines={expandOfferLines}
                  onExpandOfferLinesChange={setExpandOfferLines}
                />
                <InvoicePreview
                  basis="bookings"
                  bookings={displayBookings}
                  customerName={job.customer?.name || 'Unknown Customer'}
                  customerAddress={job.customer?.address ?? null}
                  companyName={companyDetail?.name ?? '—'}
                  companyAddress={companyDetail?.address ?? null}
                  job={job}
                  employees={companyEmployees}
                  contacts={customerContacts}
                  vatIncluded={invoiceWithVat}
                  onVatIncludedChange={setInvoiceWithVat}
                  message={invoicePreviewMessage}
                  onMessageChange={setInvoicePreviewMessage}
                  ourRef={invoicePreviewOurRef}
                  onOurRefChange={setInvoicePreviewOurRef}
                  theirRef={invoicePreviewTheirRef}
                  onTheirRefChange={setInvoicePreviewTheirRef}
                  daysUntilDue={getDaysUntilDue()}
                  lineDiscountOverrides={lineDiscountOverrides}
                  onLineDiscountChange={(lineId, pct) =>
                    setLineDiscountOverrides((prev) => ({
                      ...prev,
                      [lineId]: pct,
                    }))
                  }
                  editedLines={editedInvoiceLines}
                  onLineChange={handleLineChange}
                  onAddLine={handleAddInvoiceLine}
                  onRemoveLine={handleRemoveInvoiceLine}
                  onReorderLines={setEditedInvoiceLines}
                  highlightedLineIds={highlightedLineIds}
                  acceptedOfferTotalExVat={acceptedOfferTotalExVat}
                />
              </>
            )}

            <Flex gap="3" mt="4" justify="end">
              {previewBookings && (
                <Tooltip
                  content={
                    !canSendInvoice
                      ? 'Customer must be linked to Conta before sending invoices.'
                      : undefined
                  }
                >
                  <span style={{ display: 'inline-block' }}>
                    <Button
                      onClick={() => {
                        void createInvoiceFromBookingsWithMessage(
                          previewBookings,
                          editedInvoiceLines,
                          lineDiscountOverrides,
                          invoicePreviewMessage,
                          invoicePreviewOurRef || undefined,
                          invoicePreviewTheirRef || undefined,
                          invoiceWithVat,
                          previewSourceOffer?.id ?? null,
                        )
                      }}
                      disabled={isSendingInvoice || !canSendInvoice}
                    >
                      {isSendingInvoice ? (
                        <>
                          <Spinner size="1" />
                          Sending…
                        </>
                      ) : (
                        <>
                          <GoogleDocs width={16} height={16} />
                          Send Invoice
                        </>
                      )}
                    </Button>
                  </span>
                </Tooltip>
              )}
              <Dialog.Close>
                <Button variant="soft" disabled={isSendingInvoice}>
                  Close
                </Button>
              </Dialog.Close>
            </Flex>
          </Box>
        </Dialog.Content>
      </Dialog.Root>

      {/* After preview in DOM so this layers above the preview when both are open */}
      <Dialog.Root
        open={manualSendDialogOpen}
        onOpenChange={(open) => {
          if (!open && isSendingInvoice) return
          if (!open) {
            closeManualSendDialog()
          }
        }}
      >
        <Dialog.Content size="3" style={{ maxWidth: '520px' }}>
          <Box style={{ position: 'relative' }}>
            {isSendingInvoice && (
              <Box
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                  zIndex: 10,
                  borderRadius: 8,
                  background:
                    'color-mix(in srgb, var(--color-panel-solid) 92%, transparent)',
                }}
              >
                {invoiceSendPhase === 'success' ? (
                  <Flex
                    className="motion-success-enter"
                    direction="column"
                    align="center"
                    gap="3"
                  >
                    <CheckCircle
                      width={40}
                      height={40}
                      color="var(--green-9)"
                    />
                    <Text size="3" weight="medium" color="green">
                      Invoice created successfully
                    </Text>
                    <Text size="2" color="gray" align="center">
                      Downloading PDF…
                    </Text>
                  </Flex>
                ) : (
                  <>
                    <Spinner size="3" />
                    <Text size="3" weight="medium">
                      Creating invoice…
                    </Text>
                    <Text size="2" color="gray" align="center">
                      Waiting for confirmation from Conta.
                    </Text>
                  </>
                )}
              </Box>
            )}
            <Flex justify="between" align="start" gap="3">
              <Box style={{ minWidth: 0 }}>
                <Dialog.Title>Customer cannot receive EHF</Dialog.Title>
                <Dialog.Description size="2" color="gray" mb="2">
                  This customer is not set up to receive invoices through the
                  Norwegian electronic invoicing network (EHF). Conta cannot
                  deliver the invoice to them automatically.
                </Dialog.Description>
              </Box>
              <DialogCloseIconButton disabled={isSendingInvoice} />
            </Flex>
            {manualSendReason ? (
              <Box
                mb="3"
                p="2"
                style={{
                  borderRadius: 6,
                  background: 'var(--gray-a3)',
                }}
              >
                <Text size="2" color="gray">
                  {manualSendReason}
                </Text>
              </Box>
            ) : null}
            <Text size="2" weight="medium" mb="4" as="p">
              Do you want to create the invoice in Conta anyway and download the
              PDF so you can send it to the customer yourself (email, post,
              etc.)?
            </Text>
            <Flex gap="3" justify="end">
              <Dialog.Close>
                <Button variant="soft" disabled={isSendingInvoice}>
                  Cancel
                </Button>
              </Dialog.Close>
              <Button onClick={confirmManualSend} disabled={isSendingInvoice}>
                {isSendingInvoice ? (
                  <>
                    <Spinner size="1" />
                    Creating…
                  </>
                ) : (
                  'Download PDF and send myself'
                )}
              </Button>
            </Flex>
          </Box>
        </Dialog.Content>
      </Dialog.Root>
    </Box>
  )
}
