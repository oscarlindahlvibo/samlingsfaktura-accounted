/**
 * Payment details from Accounted's company settings (bankgiro, plusgiro, Swish, IBAN) and the
 * Swish QR payload. The Swish payload follows the format Accounted itself uses on its invoices
 * (lib/payments/swish.ts): C<number>;<amount>;<message>;0, where the trailing 0 locks the
 * payee, amount and message so the Swish app opens prefilled.
 */

/** Digits only; "123 123 45 67" and "+46 70 123 45 67" become comparable. A +46 prefix turns into a leading 0. */
export function normaliseSwish(value) {
  const raw = String(value ?? '').replace(/[\s-]/g, '')
  const digits = raw.startsWith('+46') ? `0${raw.slice(3)}` : raw.startsWith('0046') ? `0${raw.slice(4)}` : raw
  return /^\d+$/.test(digits) ? digits : ''
}

/** A Swish business number (123XXXXXXX, 10 digits) or a mobile number (07XXXXXXXX, 10 digits). */
export function isValidSwish(number) {
  return /^123\d{7}$/.test(number) || /^07\d{8}$/.test(number)
}

/** The QR payload, or null when the number is invalid or the amount is not positive. */
export function swishPayload(swish, amount, message) {
  const number = normaliseSwish(swish)
  if (!number || !isValidSwish(number)) return null
  if (!(amount > 0)) return null
  const amt = (Math.round(amount * 100) / 100).toFixed(2)
  const msg = String(message ?? '').replace(/;/g, ' ').trim().slice(0, 50)
  return `C${number};${amt};${msg};0`
}

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '')

/**
 * Read the payment fields out of an accounted_get_company_settings answer.
 * Per-currency accounts (invoice_payment_accounts) win over the top-level fields; the top-level
 * fields are the SEK account. Returns null when the answer has nothing usable.
 */
export function paymentFromSettings(data, currency = 'SEK') {
  if (!data || typeof data !== 'object') return null
  const perCurrency = data.invoice_payment_accounts?.[currency]
  const acc = perCurrency ?? (currency === 'SEK' ? data : null)
  if (!acc) return null
  const out = {
    bankgiro: data.invoice_show_bankgiro === false ? '' : str(acc.bankgiro),
    plusgiro: data.invoice_show_plusgiro === false ? '' : str(acc.plusgiro),
    swish: str(acc.swish),
    showSwish: data.invoice_show_swish === true,
    iban: str(acc.iban),
    bic: str(acc.bic),
  }
  return out.bankgiro || out.plusgiro || out.swish || out.iban ? out : null
}

/** Printable payment lines, in the order Accounted shows them. */
export function paymentLines(p) {
  if (!p) return []
  const lines = []
  if (p.bankgiro) lines.push(`Bankgiro: ${p.bankgiro}`)
  if (p.plusgiro) lines.push(`Plusgiro: ${p.plusgiro}`)
  if (p.swish && p.showSwish) lines.push(`Swish: ${p.swish}`)
  if (p.iban) lines.push(`IBAN: ${p.iban}${p.bic ? `  BIC: ${p.bic}` : ''}`)
  return lines
}

/** Swish QR payload for a document, or null (not SEK, display off, no valid number, nothing to pay). */
export function swishForDocument(p, { currency, amount, number }) {
  if (!p?.showSwish || currency !== 'SEK') return null
  return swishPayload(p.swish, amount, number)
}

const hex = (v) => (/^#[0-9a-fA-F]{6}$/.test(String(v ?? '')) ? String(v) : null)

/** 556000-0001 whether Accounted stores it with or without the dash. */
function formatOrg(v) {
  const digits = String(v ?? '').replace(/\D/g, '')
  return digits.length === 10 ? `${digits.slice(0, 6)}-${digits.slice(6)}` : str(v)
}

/**
 * Company details and invoice branding from an accounted_get_company_settings answer, so the
 * collective document looks like the company's own invoices: colors, header and footer text,
 * where the company name sits, and the sender block. Returns null when there is no usable answer.
 * The font family is not applied (the PDF writer only has Helvetica); the logo is not part of
 * the answer, it stays an upload in the app.
 */
export function brandFromSettings(data) {
  if (!data || typeof data !== 'object' || !str(data.company_name)) return null
  return {
    name: str(data.company_name),
    orgNumber: formatOrg(data.org_number),
    address: [str(data.address_line1), str(data.address_line2)].filter(Boolean).join(', '),
    postalCode: str(data.postal_code),
    city: str(data.city),
    email: str(data.email),
    phone: str(data.phone),
    website: str(data.website),
    vatNumber: str(data.vat_number),
    fSkatt: data.f_skatt === true,
    primaryColor: hex(data.invoice_primary_color),
    accentColor: hex(data.invoice_accent_color),
    headerText: str(data.invoice_header_text).slice(0, 160),
    footerText: str(data.invoice_footer_text).slice(0, 200),
    showName: data.invoice_show_company_name !== false,
    namePosition: data.invoice_company_name_position === 'footer' ? 'footer' : 'header',
    showLogo: data.invoice_show_logo !== false,
  }
}
