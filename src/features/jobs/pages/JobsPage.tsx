import * as React from 'react'
import { Box, Flex, IconButton, Text, Tooltip } from '@radix-ui/themes'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { CheckCircle, CloudSync, LotOfCash, Sparks } from 'iconoir-react'
import { useCompany } from '@shared/companies/CompanyProvider'
import { useAuthz } from '@shared/auth/useAuthz'
import { companyExpansionQuery } from '@features/company/api/queries'
import { jobsAccountingUnverifiedQuery } from '@features/home/api/jobsAccountingUnverifiedQuery'
import { jobsReadyToInvoiceQuery } from '@features/home/api/jobsReadyToInvoiceQuery'
import { useCompanyWriteAccess } from '@features/demo/hooks/useCompanyWriteAccess'
import {
  useRegisterShortcutAction,
  useResolvedShortcuts,
} from '@shared/hotkeys'
import { useInitialPageLoad } from '@shared/ui/hooks/useInitialPageLoad'
import { getTabNavShortcutLabels } from '@shared/lib/keyboardShortcuts'
import {
  MobileSplitSkeleton,
  MobileSplitView,
  useMobileInspectorDrawer,
} from '@app/layout/mobile'
import {
  SPLIT_LEFT_WIDTH,
  SplitPage,
  SplitPageSkeleton,
  useSplitLayout,
} from '@app/layout/split'
import JobsList from '../components/JobsList'
import JobsFilter, { DEFAULT_STATUS_FILTER } from '../components/JobsFilter'
import JobInspector from '../components/JobInspector'
import PinRecurringJobsPopover from '../components/PinRecurringJobsPopover'
import RecurringJobInspector from '../components/RecurringJobInspector'
import SyncContaPaidInvoicesDialog from '../components/dialogs/SyncContaPaidInvoicesDialog'
import { jobsIndexInfiniteQuery } from '../api/queries'
import { myJobIdsQuery } from '../api/myJobIdsQuery'
import { resolveJobsIndexListArgs } from '../utils/resolveJobsIndexListArgs'
import type { JobStatus, JobsListScope, JobsPageSelection } from '../types'

function JobInspectorTabShortcutTip() {
  const resolved = useResolvedShortcuts()
  const tabNavShortcutLabels = getTabNavShortcutLabels({
    prev: resolved['nav.tabPrev'],
    next: resolved['nav.tabNext'],
  })

  return (
    <Tooltip
      content={`Switch tabs: ${tabNavShortcutLabels.prev} and ${tabNavShortcutLabels.next}`}
    >
      <Flex align="center" gap="1" style={{ flexShrink: 0, cursor: 'default' }}>
        <Sparks width={14} height={14} />
        <Text size="1" color="gray">
          Pro tip
        </Text>
      </Flex>
    </Tooltip>
  )
}

export default function JobsPage() {
  const { companyId } = useCompany()
  const { userId, companyRole } = useAuthz()
  const { canWrite } = useCompanyWriteAccess()
  const { isLarge, hasSlots } = useSplitLayout()
  const createJobShortcutRef = React.useRef<(() => void) | null>(null)
  useRegisterShortcutAction(
    'create.job',
    () => createJobShortcutRef.current?.(),
    canWrite,
  )
  const navigate = useNavigate()
  const location = useLocation()
  const search = location.search as Record<string, unknown>
  const jobId = (search.jobId as string | undefined) || undefined
  const recurringJobId =
    (search.recurringJobId as string | undefined) || undefined
  const tab = (search.tab as string | undefined) || undefined

  const writeSelectionToUrl = React.useCallback(
    (next: JobsPageSelection, nextTab?: string) => {
      const resolvedTab =
        next == null
          ? undefined
          : nextTab !== undefined
            ? nextTab
            : next.kind === 'job' || next.kind === 'recurring_job'
              ? tab
              : undefined
      void navigate({
        to: '/jobs',
        search: {
          jobId: next?.kind === 'job' ? next.id : undefined,
          recurringJobId: next?.kind === 'recurring_job' ? next.id : undefined,
          tab: resolvedTab || undefined,
        },
        replace: true,
      })
    },
    [navigate, tab],
  )

  const { data: expansion } = useQuery({
    ...(companyId
      ? companyExpansionQuery({ companyId })
      : {
          queryKey: ['company', 'none', 'expansion'] as const,
          queryFn: () => Promise.resolve(null),
        }),
    enabled: !!companyId,
  })

  const contaOrgId =
    expansion?.accounting_software === 'conta' &&
    expansion.accounting_organization_id &&
    expansion.accounting_api_key_active !== false
      ? expansion.accounting_organization_id
      : null
  const [syncPaidOpen, setSyncPaidOpen] = React.useState(false)
  const [selection, setSelection] = React.useState<JobsPageSelection>(() => {
    if (recurringJobId) return { kind: 'recurring_job', id: recurringJobId }
    if (jobId) return { kind: 'job', id: jobId }
    return null
  })
  const [listScope, setListScope] = React.useState<JobsListScope>(() =>
    recurringJobId
      ? { kind: 'recurring', id: recurringJobId, title: 'Recurring job' }
      : null,
  )
  const [seriesTab, setSeriesTab] = React.useState(() =>
    recurringJobId && tab ? tab : 'overview',
  )

  React.useEffect(() => {
    if (!recurringJobId) return
    if (tab) setSeriesTab(tab)
  }, [recurringJobId, tab])
  const { drawerOpen, setDrawerOpen, openDrawer, toggleDrawer } =
    useMobileInspectorDrawer(isLarge)
  const [statusFilter, setStatusFilter] = React.useState([
    ...DEFAULT_STATUS_FILTER,
  ])
  const [showOnlyArchived, setShowOnlyArchived] = React.useState(false)
  const [showJobsInRecurringSeries, setShowJobsInRecurringSeries] =
    React.useState(false)
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [readyToInvoiceFilter, setReadyToInvoiceFilter] = React.useState(false)
  const [accountingUnverifiedFilter, setAccountingUnverifiedFilter] =
    React.useState(false)
  const [showMyJobsOnly, setShowMyJobsOnly] = React.useState(false)
  const isFreelancer = companyRole === 'freelancer'
  const canFilterMyJobs = !isFreelancer
  const myJobsFilterActive = showMyJobsOnly && canFilterMyJobs

  const { data: jobsReadyToInvoice = [] } = useQuery({
    ...jobsReadyToInvoiceQuery({
      companyId: companyId ?? '',
      userId: userId ?? '',
    }),
    enabled: !!companyId && !!userId,
  })
  const readyToInvoiceCount = jobsReadyToInvoice.length
  const showReadyToInvoiceButton =
    readyToInvoiceCount > 0 || readyToInvoiceFilter

  const { data: jobsAccountingUnverified = [] } = useQuery({
    ...jobsAccountingUnverifiedQuery({
      companyId: companyId ?? '',
      userId: userId ?? '',
    }),
    enabled: !!companyId && !!userId,
  })
  const accountingUnverifiedCount = jobsAccountingUnverified.length
  const showAccountingUnverifiedButton =
    accountingUnverifiedCount > 0 || accountingUnverifiedFilter

  const applyReadyToInvoiceFilter = React.useCallback(() => {
    setReadyToInvoiceFilter(true)
    setAccountingUnverifiedFilter(false)
    setShowMyJobsOnly(false)
    setStatusFilter(['completed'] as Array<JobStatus>)
    setShowOnlyArchived(false)
    setDateFrom('')
    setDateTo('')
  }, [])

  const clearReadyToInvoiceFilter = React.useCallback(() => {
    setReadyToInvoiceFilter(false)
    setStatusFilter([...DEFAULT_STATUS_FILTER])
  }, [])

  const toggleReadyToInvoiceFilter = React.useCallback(() => {
    if (readyToInvoiceFilter) {
      clearReadyToInvoiceFilter()
    } else {
      applyReadyToInvoiceFilter()
    }
  }, [
    readyToInvoiceFilter,
    clearReadyToInvoiceFilter,
    applyReadyToInvoiceFilter,
  ])

  const applyAccountingUnverifiedFilter = React.useCallback(() => {
    setAccountingUnverifiedFilter(true)
    setReadyToInvoiceFilter(false)
    setShowMyJobsOnly(false)
    setStatusFilter(['invoiced', 'paid'] as Array<JobStatus>)
    setShowOnlyArchived(false)
    setDateFrom('')
    setDateTo('')
  }, [])

  const clearAccountingUnverifiedFilter = React.useCallback(() => {
    setAccountingUnverifiedFilter(false)
    setStatusFilter([...DEFAULT_STATUS_FILTER])
  }, [])

  const toggleAccountingUnverifiedFilter = React.useCallback(() => {
    if (accountingUnverifiedFilter) {
      clearAccountingUnverifiedFilter()
    } else {
      applyAccountingUnverifiedFilter()
    }
  }, [
    accountingUnverifiedFilter,
    clearAccountingUnverifiedFilter,
    applyAccountingUnverifiedFilter,
  ])

  const clearListFiltersForSearch = React.useCallback(() => {
    setReadyToInvoiceFilter(false)
    setAccountingUnverifiedFilter(false)
    setShowMyJobsOnly(false)
    setShowOnlyArchived(false)
    setShowJobsInRecurringSeries(true)
    setStatusFilter([])
    setDateFrom('')
    setDateTo('')
  }, [])

  const handleStatusFilterChange = React.useCallback(
    (next: Array<JobStatus>) => {
      setReadyToInvoiceFilter(false)
      setAccountingUnverifiedFilter(false)
      setStatusFilter(next)
    },
    [],
  )

  const handleShowOnlyArchivedChange = React.useCallback((next: boolean) => {
    setReadyToInvoiceFilter(false)
    setAccountingUnverifiedFilter(false)
    setShowOnlyArchived(next)
  }, [])

  const handleShowJobsInRecurringSeriesChange = React.useCallback(
    (next: boolean) => {
      setReadyToInvoiceFilter(false)
      setAccountingUnverifiedFilter(false)
      setShowJobsInRecurringSeries(next)
    },
    [],
  )

  const handleShowMyJobsOnlyChange = React.useCallback((next: boolean) => {
    if (next) {
      setReadyToInvoiceFilter(false)
      setAccountingUnverifiedFilter(false)
    }
    setShowMyJobsOnly(next)
  }, [])

  const handlePeriodChange = React.useCallback(
    (range: { startDate: string; endDate: string }) => {
      if (range.startDate || range.endDate) {
        setReadyToInvoiceFilter(false)
        setAccountingUnverifiedFilter(false)
      }
      setDateFrom(range.startDate)
      setDateTo(range.endDate)
    },
    [],
  )

  React.useEffect(() => {
    if (recurringJobId) {
      setSelection({ kind: 'recurring_job', id: recurringJobId })
      setListScope((prev) =>
        prev?.id === recurringJobId
          ? prev
          : { kind: 'recurring', id: recurringJobId, title: 'Recurring job' },
      )
    } else if (jobId) {
      setSelection({ kind: 'job', id: jobId })
    }
  }, [jobId, recurringJobId])

  const openedFromUrlRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    const urlId = recurringJobId ?? jobId
    if (!urlId || isLarge) return
    if (openedFromUrlRef.current === urlId) return
    openedFromUrlRef.current = urlId
    openDrawer()
  }, [jobId, recurringJobId, isLarge, openDrawer])

  const handleSelectJob = React.useCallback(
    (id: string | null) => {
      const next: JobsPageSelection = id ? { kind: 'job', id } : null
      setSelection(next)
      writeSelectionToUrl(next)
      if (id && !isLarge) openDrawer()
    },
    [isLarge, openDrawer, writeSelectionToUrl],
  )

  const handleSelectRecurringJob = React.useCallback(
    (id: string | null, title?: string, nextTab: string = 'overview') => {
      const next: JobsPageSelection = id ? { kind: 'recurring_job', id } : null
      setSelection(next)
      if (id) {
        setSeriesTab(nextTab)
        writeSelectionToUrl(next, nextTab)
        setListScope((prev) => ({
          kind: 'recurring',
          id,
          title:
            title ??
            (prev?.id === id ? prev.title : undefined) ??
            'Recurring job',
        }))
      } else {
        setListScope(null)
        writeSelectionToUrl(next)
      }
      if (id && !isLarge) openDrawer()
    },
    [isLarge, openDrawer, writeSelectionToUrl],
  )

  const handleSelectJobFromRecurring = React.useCallback(
    (id: string, nextTab?: string) => {
      const next: JobsPageSelection = { kind: 'job', id }
      setSelection(next)
      writeSelectionToUrl(next, nextTab)
      if (!isLarge) openDrawer()
    },
    [isLarge, openDrawer, writeSelectionToUrl],
  )

  const handleSeriesTabChange = React.useCallback(
    (nextTab: string) => {
      setSeriesTab(nextTab)
      if (selection?.kind === 'recurring_job') {
        writeSelectionToUrl(selection, nextTab)
      }
    },
    [selection, writeSelectionToUrl],
  )

  const handleExitListScope = React.useCallback(() => {
    setListScope(null)
    // True leave: drop series overview selection. Keep a member job so place isn’t lost.
    setSelection((prev) => {
      const next = prev?.kind === 'recurring_job' ? null : prev
      writeSelectionToUrl(next)
      return next
    })
  }, [writeSelectionToUrl])

  const handleOpenRecurringSeries = React.useCallback(
    (recurringId: string, title: string, nextTab: string = 'overview') => {
      setListScope({ kind: 'recurring', id: recurringId, title })
      const next: JobsPageSelection = {
        kind: 'recurring_job',
        id: recurringId,
      }
      setSeriesTab(nextTab)
      setSelection(next)
      writeSelectionToUrl(next, nextTab)
    },
    [writeSelectionToUrl],
  )

  const { data: myJobIds, isLoading: myJobIdsLoading } = useQuery({
    ...myJobIdsQuery({
      companyId: companyId ?? '',
      userId: userId ?? '',
    }),
    enabled: !!companyId && !!userId && myJobsFilterActive,
  })
  const waitingForMyJobIds = myJobsFilterActive && myJobIdsLoading
  const accountingUnverifiedIds = React.useMemo(
    () => jobsAccountingUnverified.map((job) => job.id),
    [jobsAccountingUnverified],
  )
  const onlyJobIds = myJobsFilterActive
    ? (myJobIds ?? [])
    : accountingUnverifiedFilter
      ? accountingUnverifiedIds
      : null
  const waitingForOnlyJobIds = waitingForMyJobIds

  const indexListArgs = resolveJobsIndexListArgs({
    companyRole,
    showJobsInRecurringSeries,
    readyToInvoiceFilter,
    accountingUnverifiedFilter,
    showMyJobsOnly: myJobsFilterActive,
    statusFilter,
    userId,
  })

  const { isLoading: jobsIndexLoading } = useInfiniteQuery({
    ...jobsIndexInfiniteQuery({
      companyId: companyId ?? '__none__',
      search: '',
      sortBy: 'start_at',
      sortDir: 'asc',
      userId,
      companyRole,
      showOnlyArchived,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      projectLeadUserId: indexListArgs.projectLeadUserId,
      statuses: indexListArgs.statuses,
      includeRecurringMembers: indexListArgs.includeRecurringMembers,
      onlyJobIds,
    }),
    enabled: !!companyId && !waitingForOnlyJobIds,
  })
  const showInitialSkeleton = useInitialPageLoad(jobsIndexLoading)

  if (!companyId) {
    if (!isLarge) return <MobileSplitSkeleton />
    return (
      <SplitPageSkeleton
        defaultLeftWidth={SPLIT_LEFT_WIDTH.jobs}
        minWidthPercent={15}
        title="Jobs"
      />
    )
  }

  if (showInitialSkeleton && !isLarge) return <MobileSplitSkeleton />

  if (showInitialSkeleton && !hasSlots) {
    return (
      <SplitPageSkeleton
        defaultLeftWidth={SPLIT_LEFT_WIDTH.jobs}
        minWidthPercent={15}
        title="Jobs"
      />
    )
  }

  const leftToolbar = (
    <Flex align="center" gap="0" wrap="wrap">
      {showReadyToInvoiceButton && (
        <Box className="split-header-icon-wrap">
          <IconButton
            className="split-header-icon-button"
            size="3"
            variant={readyToInvoiceFilter ? 'solid' : 'ghost'}
            color="orange"
            onClick={toggleReadyToInvoiceFilter}
            title="Ready to invoice"
            aria-label={`${readyToInvoiceCount} ready to invoice`}
          >
            <LotOfCash width={22} height={22} />
          </IconButton>
          <Box
            aria-hidden
            className={
              readyToInvoiceFilter
                ? 'split-header-icon-badge split-header-icon-badge--orange split-header-icon-badge--on-solid'
                : 'split-header-icon-badge split-header-icon-badge--orange'
            }
          >
            {readyToInvoiceCount}
          </Box>
        </Box>
      )}
      {showAccountingUnverifiedButton && (
        <Box className="split-header-icon-wrap">
          <IconButton
            className="split-header-icon-button"
            size="3"
            variant={accountingUnverifiedFilter ? 'solid' : 'ghost'}
            color="red"
            onClick={toggleAccountingUnverifiedFilter}
            title="Ready to verify Accounting"
            aria-label={`${accountingUnverifiedCount} ready to verify Accounting`}
          >
            <CheckCircle width={22} height={22} />
          </IconButton>
          <Box
            aria-hidden
            className={
              accountingUnverifiedFilter
                ? 'split-header-icon-badge split-header-icon-badge--red split-header-icon-badge--on-solid'
                : 'split-header-icon-badge split-header-icon-badge--red'
            }
          >
            {accountingUnverifiedCount}
          </Box>
        </Box>
      )}
      {contaOrgId && (
        <Box className="split-header-icon-wrap">
          <IconButton
            className="split-header-icon-button"
            size="3"
            variant="ghost"
            onClick={() => setSyncPaidOpen(true)}
            title="Sync paid invoices from Conta"
            aria-label="Sync paid invoices from Conta"
          >
            <CloudSync width={22} height={22} />
          </IconButton>
        </Box>
      )}
      {companyId && userId && companyRole !== 'freelancer' && (
        <PinRecurringJobsPopover
          companyId={companyId}
          userId={userId}
          variant="header"
        />
      )}
      <JobsFilter
        statusFilter={statusFilter}
        onStatusFilterChange={handleStatusFilterChange}
        showOnlyArchived={showOnlyArchived}
        onShowOnlyArchivedChange={handleShowOnlyArchivedChange}
        showJobsInRecurringSeries={showJobsInRecurringSeries}
        onShowJobsInRecurringSeriesChange={
          handleShowJobsInRecurringSeriesChange
        }
        showMyJobsOnly={showMyJobsOnly}
        onShowMyJobsOnlyChange={handleShowMyJobsOnlyChange}
        canFilterMyJobs={canFilterMyJobs}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onPeriodChange={handlePeriodChange}
        compact={!isLarge}
      />
      {contaOrgId && (
        <SyncContaPaidInvoicesDialog
          open={syncPaidOpen}
          onOpenChange={setSyncPaidOpen}
          organizationId={contaOrgId}
        />
      )}
    </Flex>
  )

  const inspector =
    selection?.kind === 'recurring_job' ? (
      <RecurringJobInspector
        id={selection.id}
        onSelectJob={handleSelectJobFromRecurring}
        onArchived={() => setSelection(null)}
        onDeleted={() => setSelection(null)}
        initialTab={seriesTab}
        onTabChange={handleSeriesTabChange}
      />
    ) : (
      <JobInspector
        id={selection?.kind === 'job' ? selection.id : null}
        onDeleted={() => setSelection(null)}
        initialTab={tab}
        onOpenRecurringSeries={handleOpenRecurringSeries}
      />
    )

  const list = (
    <JobsList
      createShortcutRef={createJobShortcutRef}
      selection={selection}
      onSelectJob={handleSelectJob}
      onSelectRecurringJob={handleSelectRecurringJob}
      listScope={listScope}
      onExitListScope={handleExitListScope}
      seriesTab={seriesTab}
      statusFilter={statusFilter}
      showOnlyArchived={showOnlyArchived}
      showJobsInRecurringSeries={showJobsInRecurringSeries}
      dateFrom={dateFrom}
      dateTo={dateTo}
      readyToInvoiceFilter={readyToInvoiceFilter}
      accountingUnverifiedFilter={accountingUnverifiedFilter}
      showMyJobsOnly={myJobsFilterActive}
      onlyJobIds={onlyJobIds}
      waitingForMyJobIds={waitingForOnlyJobIds}
      onClearListFilters={clearListFiltersForSearch}
      compact={!isLarge}
      toolbarExtra={isLarge ? undefined : leftToolbar}
    />
  )

  if (!isLarge) {
    return (
      <MobileSplitView
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        onToggle={toggleDrawer}
        inspector={inspector}
      >
        {list}
      </MobileSplitView>
    )
  }

  return (
    <SplitPage
      defaultLeftWidth={SPLIT_LEFT_WIDTH.jobs}
      minWidthPercent={15}
      title="Jobs"
      leftToolbar={leftToolbar}
      left={list}
      leftBodyStyle={{
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
      rightToolbar={selection ? <JobInspectorTabShortcutTip /> : null}
      right={inspector}
    />
  )
}
