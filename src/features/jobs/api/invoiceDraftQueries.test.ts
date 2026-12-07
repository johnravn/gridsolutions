import { describe, expect, it } from 'vitest'
import { parseDraftData, type JobInvoiceDraftData } from './invoiceDraftQueries'

describe('parseDraftData', () => {
  it('accepts a minimal valid draft', () => {
    const draft: JobInvoiceDraftData = {
      version: 1,
      basis: 'bookings',
      invoiceWithVat: true,
      message: 'Job: Demo',
      ourRef: 'Ada',
      theirRef: 'Typed Name',
      lineDiscountOverrides: {},
      editedLines: [],
    }
    expect(parseDraftData(draft)).toEqual({
      ...draft,
      offerId: null,
      expandOfferLines: false,
      manualDescriptionLineIds: undefined,
    })
  })

  it('rejects unknown versions and incomplete payloads', () => {
    expect(
      parseDraftData({
        version: 2,
        basis: 'bookings',
        invoiceWithVat: true,
        message: '',
        ourRef: '',
        theirRef: '',
        lineDiscountOverrides: {},
        editedLines: [],
      }),
    ).toBeNull()
    expect(parseDraftData(null)).toBeNull()
    expect(parseDraftData({ version: 1 })).toBeNull()
  })
})
