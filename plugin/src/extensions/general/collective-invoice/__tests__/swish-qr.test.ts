import { describe, expect, it, vi } from 'vitest'
import type { CompanySettings, InvoicePaymentAccount } from '@/types'

vi.mock('@/lib/email/service', () => ({ getEmailService: async () => ({ sendEmail: vi.fn() }) }))
vi.mock('@/lib/email/brand-sender', () => ({ getSenderForCompany: vi.fn() }))
vi.mock('@/lib/email/invoice-sender', () => ({ resolveInvoiceSender: vi.fn() }))
vi.mock('@/lib/invoices/pdf-render-helpers', () => ({ prepareInvoicePdfRender: vi.fn() }))
vi.mock('@/lib/core/documents/document-service', () => ({}))
vi.mock('../lib/fee-entry', () => ({ createCollectiveFeeEntry: vi.fn() }))

import { swishQrFor } from '../lib/service'

const company = (show: boolean | null) => ({ invoice_show_swish: show }) as unknown as CompanySettings
const account = (swish: string | null) => ({ swish }) as unknown as InvoicePaymentAccount

describe('swishQrFor', () => {
  it('returns a PNG data URL for a SEK document with a valid shown Swish number', async () => {
    const out = await swishQrFor(company(true), account('123 026 73 93'), 'SEK', 9998, 'SF-00001')
    expect(out).toMatch(/^data:image\/png;base64,/)
  })

  it('prints no code for a foreign currency', async () => {
    expect(await swishQrFor(company(true), account('1230267393'), 'EUR', 100, 'SF-1')).toBeNull()
  })

  it('prints no code when the company hides Swish', async () => {
    expect(await swishQrFor(company(false), account('1230267393'), 'SEK', 100, 'SF-1')).toBeNull()
    expect(await swishQrFor(company(null), account('1230267393'), 'SEK', 100, 'SF-1')).toBeNull()
  })

  it('prints no code without a valid number or a positive amount', async () => {
    expect(await swishQrFor(company(true), account(null), 'SEK', 100, 'SF-1')).toBeNull()
    expect(await swishQrFor(company(true), account('12345'), 'SEK', 100, 'SF-1')).toBeNull()
    expect(await swishQrFor(company(true), account('1230267393'), 'SEK', 0, 'SF-1')).toBeNull()
  })
})
