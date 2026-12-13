import React from 'react'
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { formatDate } from '@/lib/utils'
import { formatOrgNumberDisplay } from '@/lib/invariants/org-number'
import { formatPostalAddress, postalPlaceLine } from '@/lib/invoices/postal-address'
import { formatPdfAmount } from '@/lib/invoices/pdf/format'
import { PAYMENT_AREA_GAP_PT, PAYMENT_AREA_HEIGHT_PT } from '@/lib/invoices/pdf/geometry'
import { brandingFromCompanySettings, createStyles } from '@/lib/invoices/pdf/styles'
import { money } from './format'
import type { CompanySettings, Customer, InvoicePaymentAccount } from '@/types'
import type { Statement } from '../types'

export type PdfLanguage = 'sv' | 'en'

const TEXT = {
  sv: {
    titleInvoice: 'Samlingsfaktura',
    titleReminder: 'Samlingspåminnelse',
    number: 'Nummer',
    date: 'Datum',
    payBy: 'Betala senast',
    customer: 'Kund',
    orgNumber: 'Org.nr',
    customerNumber: 'Kundnr',
    invoiceNo: 'Fakturanr',
    invoiceDate: 'Fakturadatum',
    dueDate: 'Förfallodatum',
    daysOverdue: 'Dagar förfallen',
    remaining: 'Kvar att betala',
    interest: 'Ränta',
    overdue: 'Förfallet belopp',
    notDue: 'Ej förfallet (förfaller senare)',
    interestTotal: 'Dröjsmålsränta',
    fee: 'Påminnelseavgift',
    feePerInvoice: 'Påminnelseavgift (per förfallen faktura)',
    allOpen: 'Summa öppna fakturor',
    payNow: 'Att betala nu',
    payAll: 'Att betala',
    feeSekExtra: 'Påminnelseavgift, betalas i SEK',
    feeAccount: 'Avgiften betalas i SEK till',
    payment: 'Betalning',
    reference: 'Ange som referens',
    bankgiro: 'Bankgiro',
    plusgiro: 'Plusgiro',
    iban: 'IBAN',
    bank: 'Bank',
    swish: 'Swish',
    swishScan: 'Skanna för att betala med Swish',
    from: 'Från',
    to: 'Till',
    message: 'Meddelande',
    toPay: 'Att betala',
    bicSwift: 'BIC/SWIFT',
    pageOf: 'Sida',
    account: 'Konto',
    reminderNote:
      'Fakturor som ännu inte förfallit ingår endast som information och ska betalas senast på respektive förfallodatum. Dröjsmålsränta enligt räntelagen.',
    invoiceNote:
      'Respektive fakturas förfallodatum gäller. Du kan betala hela summan samlat med referensen ovan.',
    preview: 'FÖRHANDSVISNING',
    fSkatt: 'Godkänd för F-skatt',
    vatNumber: 'Momsreg.nr',
    page: 'Sida',
  },
  en: {
    titleInvoice: 'Combined invoice',
    titleReminder: 'Combined payment reminder',
    number: 'Number',
    date: 'Date',
    payBy: 'Pay by',
    customer: 'Customer',
    orgNumber: 'Org. no.',
    customerNumber: 'Customer no.',
    invoiceNo: 'Invoice no.',
    invoiceDate: 'Invoice date',
    dueDate: 'Due date',
    daysOverdue: 'Days overdue',
    remaining: 'Amount due',
    interest: 'Interest',
    overdue: 'Overdue amount',
    notDue: 'Not yet due (falls due later)',
    interestTotal: 'Late payment interest',
    fee: 'Reminder fee',
    feePerInvoice: 'Reminder fee (per overdue invoice)',
    allOpen: 'Total open invoices',
    payNow: 'Amount to pay now',
    payAll: 'Amount to pay',
    feeSekExtra: 'Reminder fee, payable in SEK',
    feeAccount: 'The fee is paid in SEK to',
    payment: 'Payment',
    reference: 'Use as reference',
    bankgiro: 'Bankgiro',
    plusgiro: 'Plusgiro',
    iban: 'IBAN',
    bank: 'Bank',
    swish: 'Swish',
    swishScan: 'Scan to pay with Swish',
    from: 'From',
    to: 'To',
    message: 'Message',
    toPay: 'To pay',
    bicSwift: 'BIC/SWIFT',
    pageOf: 'Page',
    account: 'Account',
    reminderNote:
      'Invoices that are not yet due are listed for information only and are payable by their own due dates. Late payment interest under the Swedish Interest Act.',
    invoiceNote: 'Each invoice keeps its own due date. You may pay the full amount in one payment using the reference above.',
    preview: 'PREVIEW',
    fSkatt: 'Approved for F-tax',
    vatNumber: 'VAT no.',
    page: 'Page',
  },
} as const

const col = StyleSheet.create({
  inv: { flex: 1.6, paddingRight: 8 },
  date: { flex: 1.5, paddingRight: 8 },
  due: { flex: 1.5, paddingRight: 8 },
  days: { flex: 1.9, textAlign: 'right', paddingRight: 8 },
  interest: { flex: 1.5, textAlign: 'right', paddingRight: 8 },
  amount: { flex: 1.7, textAlign: 'right' },
})

const WATERMARK_COLOR = '#4b5563'

export interface CollectivePdfProps {
  /** Document number, or a placeholder for a preview. */
  number: string
  statement: Statement
  customer: Pick<
    Customer,
    'name' | 'address_line1' | 'postal_code' | 'city' | 'org_number' | 'customer_number' | 'language'
  >
  /** company_settings, with logo_url already resolved to a data URL when possible. */
  company: CompanySettings
  /** SEK payment instructions (resolveInvoicePaymentAccount). */
  account: InvoicePaymentAccount | null
  /** SEK account the fee is paid to when the document currency is not SEK. */
  feeAccount?: InvoicePaymentAccount | null
  issueDate: string
  payBy: string
  message: string
  preview?: boolean
  /** Swish payment QR as a PNG data URL (SEK documents with a valid Swish number), else null. */
  swishQr?: string | null
}

interface PageContext {
  pageNumber: number
  totalPages?: number
}

/**
 * The collective document in the same design as Accounted's own invoice
 * (lib/invoices/pdf-template.tsx): the shared stylesheet, an identity band with
 * logo, title and three columns, the line table, the totals, the grey payment
 * area at the bottom of the last page, and the statutory footer with page
 * numbers.
 */
export function CollectiveInvoicePDF(props: CollectivePdfProps) {
  const { statement, customer, company, account } = props
  const lang: PdfLanguage = customer.language === 'en' ? 'en' : 'sv'
  const t = TEXT[lang]
  const styles = createStyles(brandingFromCompanySettings(company))
  const isReminder = statement.kind === 'reminder'
  const totals = statement.totals
  const showInterest = totals.interest_total > 0
  const feeLabel = statement.fee_mode === 'per_invoice' ? t.feePerInvoice : t.fee
  const title = isReminder ? t.titleReminder : t.titleInvoice
  const logoUrl = (company.invoice_show_logo ?? true) ? company.logo_url : null
  const headerText = company.invoice_header_text?.trim() || null
  const footerText = company.invoice_footer_text?.trim() || null
  const sellerAddress = formatPostalAddress(company, null)
  const buyerAddress = formatPostalAddress(customer as never, null)

  const statutoryLine = [
    company.company_name,
    company.address_line1,
    postalPlaceLine(company),
    company.org_number ? `${t.orgNumber} ${formatOrgNumberDisplay(company.org_number)}` : null,
    company.vat_registered !== false && company.vat_number ? `${t.vatNumber} ${company.vat_number}` : null,
    company.f_skatt ? t.fSkatt : null,
  ]
    .filter((part): part is string => !!part)
    .map((part) => part.replace(/ /g, ' '))
    .join(' · ')

  const rows: { key: string; label: string; value: string; emphasis?: boolean }[] = []
  if (account?.bankgiro) rows.push({ key: 'bg', label: t.bankgiro, value: account.bankgiro })
  if (account?.plusgiro) rows.push({ key: 'pg', label: t.plusgiro, value: account.plusgiro })
  if (account?.clearing_number && account.account_number) {
    rows.push({
      key: 'acct',
      label: account.bank_name ?? t.bank,
      value: `${account.clearing_number}-${account.account_number}`,
    })
  }
  if (account?.swish) rows.push({ key: 'swish', label: t.swish, value: account.swish })
  if (account?.iban) rows.push({ key: 'iban', label: t.iban, value: account.iban })
  if (account?.iban && account.bic) rows.push({ key: 'bic', label: t.bicSwift, value: account.bic })
  if (statement.currency !== 'SEK' && totals.fee_total > 0 && props.feeAccount) {
    const f = props.feeAccount
    const value = f.bankgiro ? `${t.bankgiro} ${f.bankgiro}` : f.plusgiro ? `${t.plusgiro} ${f.plusgiro}` : f.iban ? `${t.iban} ${f.iban}` : ''
    if (value) rows.push({ key: 'fee', label: t.feeAccount, value })
  }
  rows.push({ key: 'msg', label: t.message, value: props.number, emphasis: true })

  const metaItem = (label: string, value: string) => (
    <View style={styles.metaItem}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text style={styles.metaValue}>{value}</Text>
    </View>
  )

  const paymentArea = (
    <View style={styles.paymentArea}>
      <View style={styles.areaLeft}>
        <Text style={styles.areaKicker}>{t.payment}</Text>
        <Text style={styles.areaLabel}>{isReminder ? t.payNow : t.toPay}</Text>
        <Text style={styles.areaAmount}>{formatPdfAmount(totals.pay_amount, lang)}</Text>
        <Text style={styles.areaQuiet}>{statement.currency}</Text>
        <View style={styles.areaDetail}>
          <Text style={styles.areaLabel}>{t.payBy}</Text>
          <Text style={styles.areaDetailValue}>{formatDate(props.payBy)}</Text>
        </View>
      </View>
      <View style={styles.areaMiddle}>
        {rows.map((row) => (
          <View key={row.key} style={styles.areaRow}>
            <Text style={styles.areaRowLabel}>{row.label}</Text>
            <Text style={row.emphasis ? styles.areaRowValueStrong : styles.areaRowValue}>{row.value}</Text>
          </View>
        ))}
      </View>
      <View style={styles.areaSlot}>
        {props.swishQr ? (
          <>
            <View style={styles.qrBox}>
              {/* @react-pdf Image has no alt prop; the caption names the code. */}
              {/* eslint-disable-next-line jsx-a11y/alt-text */}
              <Image src={props.swishQr} style={styles.qrBox} />
            </View>
            <Text style={styles.qrCaption}>{t.swishScan}</Text>
          </>
        ) : null}
      </View>
    </View>
  )

  return (
    <Document title={`${title} ${props.number}`}>
      <Page size="A4" style={styles.page}>
        {/* Pages 2 and later: a running header in place of the identity band. */}
        <View
          fixed
          style={styles.runningHeaderFrame}
          render={(context) => {
            const { pageNumber, totalPages } = context as PageContext
            if (pageNumber <= 1) return null
            return (
              <View style={styles.runningHeader}>
                <Text style={styles.runningHeaderText}>
                  {[company.company_name, `${title} ${props.number}`, customer.name].filter(Boolean).join(' · ')}
                </Text>
                <Text style={styles.runningHeaderPage}>
                  {t.pageOf} {pageNumber}{totalPages ? ` / ${totalPages}` : ''}
                </Text>
              </View>
            )
          }}
        />

        <View style={styles.band} wrap={false}>
          <View style={styles.bandTop}>
            <View style={styles.logoSlot}>
              {logoUrl ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <Image src={logoUrl} style={styles.logo} />
              ) : (
                <Text style={styles.slotName}>{company.company_name}</Text>
              )}
            </View>
            <View style={styles.titleBlock}>
              <Text style={styles.title}>{title.toUpperCase()}</Text>
              <Text style={styles.titleNumber}>
                {t.number} {props.number}
              </Text>
            </View>
          </View>
          {headerText ? <Text style={styles.headerText}>{headerText}</Text> : null}

          <View style={styles.meta}>
            <View style={styles.metaColumn}>
              {metaItem(t.date, formatDate(props.issueDate))}
              {metaItem(t.payBy, formatDate(props.payBy))}
            </View>
            <View style={styles.metaColumn}>
              <Text style={styles.metaLabel}>{t.from}</Text>
              <Text style={styles.metaNameFull}>{company.company_name}</Text>
              {sellerAddress.map((line, index) => (
                <Text key={`s${index}`} style={styles.metaLineFull}>
                  {line}
                </Text>
              ))}
              {company.email ? <Text style={styles.metaLine}>{company.email}</Text> : null}
            </View>
            <View style={styles.metaColumnLast}>
              <Text style={styles.metaLabel}>{t.to}</Text>
              <Text style={styles.metaNameFull}>{customer.name}</Text>
              {buyerAddress.map((line, index) => (
                <Text key={`b${index}`} style={styles.metaLineFull}>
                  {line}
                </Text>
              ))}
              {customer.org_number ? (
                <Text style={styles.metaLineFull}>
                  {t.orgNumber} {customer.org_number}
                </Text>
              ) : null}
              {customer.customer_number ? (
                <Text style={styles.metaLine}>
                  {t.customerNumber} {customer.customer_number}
                </Text>
              ) : null}
            </View>
          </View>
        </View>

        <View>
          <View style={styles.tableHeader} fixed>
            <Text style={[styles.tableHeaderText, col.inv]}>{t.invoiceNo}</Text>
            <Text style={[styles.tableHeaderText, col.date]}>{t.invoiceDate}</Text>
            <Text style={[styles.tableHeaderText, col.due]}>{t.dueDate}</Text>
            <Text style={[styles.tableHeaderText, col.days]}>{t.daysOverdue}</Text>
            {showInterest ? <Text style={[styles.tableHeaderText, col.interest]}>{t.interest}</Text> : null}
            <Text style={[styles.tableHeaderText, col.amount]}>{t.remaining}</Text>
          </View>
          {statement.lines.map((line) => (
            <View key={line.invoice_id} style={styles.tableRow} wrap={false}>
              <Text style={col.inv}>{line.invoice_number}</Text>
              <Text style={col.date}>{line.invoice_date ? formatDate(line.invoice_date) : ''}</Text>
              <Text style={col.due}>{formatDate(line.due_date)}</Text>
              <Text style={col.days}>{line.days_overdue > 0 ? String(line.days_overdue) : ''}</Text>
              {showInterest ? (
                <Text style={col.interest}>{line.interest > 0 ? money(line.interest, statement.currency) : ''}</Text>
              ) : null}
              <Text style={col.amount}>{money(line.remaining, statement.currency)}</Text>
            </View>
          ))}
        </View>

        <View style={styles.totalsBlock} wrap={false}>
          <View style={styles.totals}>
            {isReminder ? (
              <>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>{t.overdue}</Text>
                  <Text style={styles.totalValue}>{money(totals.overdue_total, statement.currency)}</Text>
                </View>
                {totals.interest_total > 0 ? (
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{t.interestTotal}</Text>
                    <Text style={styles.totalValue}>{money(totals.interest_total, statement.currency)}</Text>
                  </View>
                ) : null}
                {totals.fee_total > 0 && statement.currency === 'SEK' ? (
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{feeLabel}</Text>
                    <Text style={styles.totalValue}>{money(totals.fee_total, 'SEK')}</Text>
                  </View>
                ) : null}
                {totals.not_due_total > 0 ? (
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{t.notDue}</Text>
                    <Text style={styles.totalValue}>{money(totals.not_due_total, statement.currency)}</Text>
                  </View>
                ) : null}
              </>
            ) : (
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>{t.allOpen}</Text>
                <Text style={styles.totalValue}>{money(totals.invoices_total, statement.currency)}</Text>
              </View>
            )}
            <View style={styles.grandTotal}>
              <Text style={styles.grandTotalLabel}>{isReminder ? t.payNow : t.payAll}</Text>
              <Text style={styles.grandTotalValue}>{money(totals.pay_amount, statement.currency)}</Text>
            </View>
            {statement.currency !== 'SEK' && totals.fee_total > 0 ? (
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>{t.feeSekExtra}</Text>
                <Text style={styles.totalValue}>{money(totals.fee_total, 'SEK')}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.finePrint}>
          {props.message ? <Text style={[styles.finePrintText, { marginBottom: 6 }]}>{props.message}</Text> : null}
          <Text style={styles.finePrintText}>{isReminder ? t.reminderNote : t.invoiceNote}</Text>
        </View>

        {/* Keeps the last page clear for the payment area drawn over it. */}
        <View wrap={false}>
          <View style={{ height: PAYMENT_AREA_HEIGHT_PT + PAYMENT_AREA_GAP_PT }} />
        </View>

        <View
          fixed
          style={styles.paymentAreaFrame}
          render={(context) => {
            const { pageNumber, totalPages } = context as PageContext
            return pageNumber === totalPages ? paymentArea : null
          }}
        />

        <View style={styles.footer} fixed>
          {footerText ? <Text style={styles.footerNote}>{footerText}</Text> : null}
          <View style={styles.footerRow}>
            <Text style={styles.footerText}>{statutoryLine}</Text>
            <Text
              style={styles.footerPage}
              render={({ pageNumber, totalPages }) => `${t.pageOf} ${pageNumber} / ${totalPages ?? pageNumber}`}
            />
          </View>
        </View>

        {props.preview ? (
          <View style={styles.draftWatermark} fixed>
            <View style={styles.draftWatermarkWord}>
              <Text style={[styles.draftWatermarkText, { fontSize: 40, letterSpacing: 2, color: WATERMARK_COLOR }]}>{t.preview}</Text>
            </View>
          </View>
        ) : null}
      </Page>
    </Document>
  )
}
