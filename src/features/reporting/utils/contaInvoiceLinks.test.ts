import { describe, expect, it } from 'vitest'
import {
  applyContaOurRefEnrichment,
  asContaOurRef,
  buildContaInvoiceLinkIndex,
  contaInvoiceMatchKeys,
  joinContaInvoicesWithLinks,
  summarizeContaInvoiceRows,
} from './contaInvoiceLinks'

describe('contaInvoiceMatchKeys', () => {
  it('includes invoiceNo and id as strings', () => {
    expect(contaInvoiceMatchKeys({ id: 88, invoiceNo: 10042 })).toEqual([
      '10042',
      '88',
    ])
  })

  it('skips empty values', () => {
    expect(contaInvoiceMatchKeys({})).toEqual([])
  })
})

describe('joinContaInvoicesWithLinks', () => {
  it('marks hits without a Grid row as unlinked', () => {
    const rows = joinContaInvoicesWithLinks(
      [
        {
          id: 1,
          invoiceNo: 100,
          customerName: 'Acme',
          invoiceDate: '2026-01-15',
          sumTotal: 1000,
          orgReference: 'Job #000100 · Ada',
        },
      ],
      [],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.linked).toBe(false)
    expect(rows[0]?.linked_jobs).toEqual([])
    expect(rows[0]?.invoice_number).toBe('100')
    expect(rows[0]?.org_reference).toBe('Job #000100 · Ada')
  })

  it('matches Conta invoiceNo to job_invoices.conta_invoice_id', () => {
    const rows = joinContaInvoicesWithLinks(
      [{ id: 9, invoiceNo: 2002, sumTotal: 500, customerName: 'Beta' }],
      [
        {
          id: 'inv-1',
          job_id: 'job-1',
          conta_invoice_id: '2002',
          status: 'created',
          org_reference: null,
          jobs: [{ id: 'job-1', title: 'Shoot', jobnr: 42 }],
        },
      ],
    )
    expect(rows[0]?.linked).toBe(true)
    expect(rows[0]?.grid_invoice_id).toBe('inv-1')
    expect(rows[0]?.linked_jobs[0]?.jobnr).toBe(42)
  })

  it('falls back to Conta id when conta_invoice_id stored that way', () => {
    const rows = joinContaInvoicesWithLinks(
      [{ id: 55, invoiceNo: 3003 }],
      [
        {
          id: 'inv-2',
          job_id: 'job-2',
          conta_invoice_id: '55',
          status: 'paid',
          org_reference: null,
          jobs: [{ id: 'job-2', title: 'Other', jobnr: null }],
        },
      ],
    )
    expect(rows[0]?.linked).toBe(true)
    expect(rows[0]?.grid_invoice_status).toBe('paid')
  })

  it('prefers Conta orgReference (Vår ref), then Grid invoice_data org ref', () => {
    const fromConta = joinContaInvoicesWithLinks(
      [{ id: 1, invoiceNo: 10, orgReference: 'From Conta' }],
      [
        {
          id: 'inv',
          job_id: 'job',
          conta_invoice_id: '10',
          status: 'created',
          org_reference: 'From Grid',
          jobs: [{ id: 'job', title: 'T', jobnr: 1 }],
        },
      ],
    )
    expect(fromConta[0]?.org_reference).toBe('From Conta')

    const fromGrid = joinContaInvoicesWithLinks(
      [{ id: 1, invoiceNo: 10 }],
      [
        {
          id: 'inv',
          job_id: 'job',
          conta_invoice_id: '10',
          status: 'created',
          org_reference: 'From Grid',
          jobs: [{ id: 'job', title: 'T', jobnr: 1 }],
        },
      ],
    )
    expect(fromGrid[0]?.org_reference).toBe('From Grid')
  })

  it('does not treat customerReference as Our ref', () => {
    const rows = joinContaInvoicesWithLinks(
      [
        {
          id: 1,
          invoiceNo: 1826,
          customerReference: 'Customer PO',
          orgReference: undefined,
        },
      ],
      [],
    )
    expect(rows[0]?.org_reference).toBeNull()
  })
})

describe('asContaOurRef', () => {
  it('trims and drops empty strings', () => {
    expect(asContaOurRef('  Martin Kornelius Fuglestad  ')).toBe(
      'Martin Kornelius Fuglestad',
    )
    expect(asContaOurRef('')).toBeNull()
    expect(asContaOurRef(null)).toBeNull()
  })
})

describe('applyContaOurRefEnrichment', () => {
  it('fills empty Our ref from Conta full-invoice map', () => {
    const joined = joinContaInvoicesWithLinks(
      [{ id: 99, invoiceNo: 1826, customerName: 'Acme' }],
      [],
    )
    expect(joined[0]?.org_reference).toBeNull()

    const enriched = applyContaOurRefEnrichment(
      joined,
      new Map([['99', 'Martin Kornelius Fuglestad']]),
    )
    expect(enriched[0]?.org_reference).toBe('Martin Kornelius Fuglestad')
  })

  it('keeps existing Our ref and ignores blank enrichments', () => {
    const joined = joinContaInvoicesWithLinks(
      [{ id: 1, invoiceNo: 10, orgReference: 'Already set' }],
      [],
    )
    const enriched = applyContaOurRefEnrichment(
      joined,
      new Map([
        ['1', 'Should not replace'],
        ['2', '  '],
      ]),
    )
    expect(enriched[0]?.org_reference).toBe('Already set')
  })
})

describe('summarizeContaInvoiceRows', () => {
  it('counts linked vs unlinked and sums totals', () => {
    const summary = summarizeContaInvoiceRows([
      {
        row_id: 'a',
        conta_invoice_id: '1',
        invoice_number: '1',
        status: null,
        invoice_date: null,
        due_date: null,
        customer_name: null,
        customer_id: null,
        org_reference: null,
        sum_net: null,
        sum_total: 100,
        sum_remaining: null,
        currency: 'NOK',
        linked: false,
        linked_jobs: [],
        grid_invoice_id: null,
        grid_invoice_status: null,
      },
      {
        row_id: 'b',
        conta_invoice_id: '2',
        invoice_number: '2',
        status: null,
        invoice_date: null,
        due_date: null,
        customer_name: null,
        customer_id: null,
        org_reference: 'Job #1',
        sum_net: null,
        sum_total: 250,
        sum_remaining: null,
        currency: 'NOK',
        linked: true,
        linked_jobs: [{ id: 'j', title: 'T', jobnr: 1 }],
        grid_invoice_id: 'g',
        grid_invoice_status: 'created',
      },
    ])
    expect(summary).toEqual({
      total_count: 2,
      linked_count: 1,
      unlinked_count: 1,
      total_amount: 350,
      linked_amount: 250,
      unlinked_amount: 100,
    })
  })
})

describe('buildContaInvoiceLinkIndex', () => {
  it('keeps the first row when duplicates share a Conta number', () => {
    const index = buildContaInvoiceLinkIndex([
      {
        id: 'first',
        job_id: 'a',
        conta_invoice_id: '10',
        status: 'created',
        org_reference: null,
        jobs: [],
      },
      {
        id: 'second',
        job_id: 'b',
        conta_invoice_id: '10',
        status: 'paid',
        org_reference: null,
        jobs: [],
      },
    ])
    expect(index.get('10')?.id).toBe('first')
  })
})
