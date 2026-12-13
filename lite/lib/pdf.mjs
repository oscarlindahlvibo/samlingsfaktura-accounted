/**
 * Minimal dependency-free PDF writer for the collective document.
 * Standard fonts only (Helvetica and Helvetica-Bold, WinAnsi), A4, text and lines.
 */
import { fmt } from './money.mjs'
import { encodeQr } from './qr.mjs'
import { swishForDocument } from './payment.mjs'

const W = 595
const H = 842
const M = 40

// Text width in 1/1000 em, approximated per character class (good enough for right alignment).
const NARROW = new Set('iljtfr.,:;\'|! ()[]/-'.split(''))
function charWidth(ch) {
  if (/[0-9]/.test(ch)) return 556
  if (ch === ' ' || ch === ',' || ch === '.' || ch === ':') return 278
  if (ch === '-') return 333
  if ('mwMW'.includes(ch)) return 833
  if (/[A-ZÅÄÖ]/.test(ch)) return 667
  if (NARROW.has(ch)) return 260
  return 520
}
// Helvetica-Bold capitals, 1/1000 em: the titles are set in capitals and right aligned.
const BOLD_CAPS = { A: 722, B: 722, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 556, K: 722, L: 611, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611, 'Å': 722, 'Ä': 722, 'Ö': 778 }
export const textWidth = (s, size, bold = false) =>
  ([...String(s)].reduce((a, c) => a + (bold && BOLD_CAPS[c] ? BOLD_CAPS[c] / 1.06 : charWidth(c)), 0) / 1000) * size * (bold ? 1.06 : 1)

const WIN1252 = { '\u20ac': 0x80, '\u2013': 0x96, '\u2014': 0x97, '\u2019': 0x92, '\u201c': 0x93, '\u201d': 0x94 }

/** Encode text to a PDF literal string in WinAnsi (cp1252). Unknown characters become "?". */
function literal(text) {
  let out = '('
  for (const ch of String(text)) {
    const code = ch.codePointAt(0)
    const byte = WIN1252[ch] ?? (code < 256 ? code : 0x3f)
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) out += '\\' + String.fromCharCode(byte)
    else if (byte < 32 || byte > 126) out += '\\' + byte.toString(8).padStart(3, '0')
    else out += String.fromCharCode(byte)
  }
  return out + ')'
}

/** "#rrggbb" to PDF "r g b" (0..1), or null when it is not a valid hex color. */
export function rgbOf(hex) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(String(hex ?? ''))
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3)).join(' ')
}

class Page {
  constructor() {
    this.ops = []
  }
  fillRect(x, y, w, h, rgb) {
    this.ops.push(`${rgb} rg ${x} ${(H - y - h).toFixed(2)} ${w} ${h} re f`)
  }
  image(name, x, y, w, h) {
    this.ops.push(`q ${w} 0 0 ${h} ${x} ${(H - y - h).toFixed(2)} cm /${name} Do Q`)
  }
  text(x, y, str, { size = 9, bold = false, align = 'left', gray = 0, rgb = null } = {}) {
    const w = textWidth(str, size, bold)
    const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x
    this.ops.push(`BT ${rgb ? `${rgb} rg` : `${gray} g`} /${bold ? 'F2' : 'F1'} ${size} Tf ${px.toFixed(2)} ${(H - y).toFixed(2)} Td ${literal(str)} Tj ET`)
  }
  line(x1, y1, x2, y2, width = 0.5, gray = 0.6, rgb = null) {
    this.ops.push(`${rgb ? `${rgb} RG` : `${gray} G`} ${width} w ${x1} ${(H - y1).toFixed(2)} m ${x2} ${(H - y2).toFixed(2)} l S`)
  }
  rect(x, y, w, h, width = 0.5, gray = 0.6, rgb = null) {
    this.ops.push(`${rgb ? `${rgb} RG` : `${gray} G`} ${width} w ${x} ${(H - y - h).toFixed(2)} ${w} ${h} re S`)
  }
  /** Draw a QR module matrix as black rectangles (horizontal runs merged), top left at (x, y). */
  qr(modules, x, y, mod) {
    modules.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (!row[c]) continue
        let end = c
        while (end + 1 < row.length && row[end + 1]) end++
        this.fillRect(+(x + c * mod).toFixed(3), +(y + r * mod).toFixed(3), +((end - c + 1) * mod).toFixed(3), +mod.toFixed(3), '0 0 0')
        c = end
      }
    })
  }
  stream() {
    return this.ops.join('\n')
  }
}

const TEXT = {
  sv: {
    reminder: 'Samlingspåminnelse', invoice: 'Samlingsfaktura', number: 'Nummer', date: 'Datum', payBy: 'Betala senast',
    customer: 'Kund', invNo: 'Fakturanr', invDate: 'Fakturadatum', due: 'Förfallodatum', days: 'Dagar förfallen',
    interest: 'Ränta', remaining: 'Kvar att betala', overdue: 'Förfallet belopp', interestTotal: 'Dröjsmålsränta',
    fee: 'Påminnelseavgift', feePer: 'Påminnelseavgift (per förfallen faktura)', notDue: 'Ej förfallet (förfaller senare)',
    allOpen: 'Summa öppna fakturor', payNow: 'Att betala nu', payAll: 'Att betala', feeSek: 'Påminnelseavgift, betalas i SEK',
    payment: 'Betalning', swishScan: 'Skanna för att betala med Swish', from: 'Från', to: 'Till', message: 'Meddelande', page: 'Sida', ref: 'Ange som referens', orgNo: 'Org.nr', vat: 'Momsreg.nr',
    noteReminder: 'Fakturor som ännu inte förfallit ingår endast som information och ska betalas senast på respektive förfallodatum.',
    noteInvoice: 'Respektive fakturas förfallodatum gäller. Du kan betala hela summan samlat med referensen ovan.',
    fSkatt: 'Godkänd för F-skatt', phone: 'Tel', web: 'Webb',
  },
  en: {
    reminder: 'Combined payment reminder', invoice: 'Statement of invoices', number: 'Number', date: 'Date', payBy: 'Pay by',
    customer: 'Customer', invNo: 'Invoice no.', invDate: 'Invoice date', due: 'Due date', days: 'Days overdue',
    interest: 'Interest', remaining: 'Amount due', overdue: 'Overdue amount', interestTotal: 'Late payment interest',
    fee: 'Reminder fee', feePer: 'Reminder fee (per overdue invoice)', notDue: 'Not yet due (falls due later)',
    allOpen: 'Total open invoices', payNow: 'Amount to pay now', payAll: 'Amount to pay', feeSek: 'Reminder fee, payable in SEK',
    payment: 'Payment', swishScan: 'Scan to pay with Swish', from: 'From', to: 'To', message: 'Message', page: 'Page', ref: 'Use as reference', orgNo: 'Org. no.', vat: 'VAT no.',
    noteReminder: 'Invoices that are not yet due are listed for information only and are payable by their own due dates.',
    noteInvoice: 'Each invoice keeps its own due date. You may pay the whole amount in one payment using the reference above.',
    fSkatt: 'Approved for F-tax', phone: 'Tel', web: 'Web',
  },
}

/**
 * company: { name, orgNumber, address, postalCode, city, email, vatNumber, paymentLines: string[] }
 * payment: details from Accounted's company settings (see payment.mjs), or null. When Swish is
 * on and valid, the payment box carries a Swish QR code for the amount to pay.
 * customer: { name, address, postalCode, city, orgNumber, language }
 * statement: from buildStatement. Returns a Buffer with the PDF.
 */
const fmtPlain = (value) => fmt(value, 'SEK').replace(/ kr$/, '')

export function renderPdf({ number, ocr = null, logo = null, statement, customer, company, payment = null, issueDate, message = '', preview = false }) {
  const t = TEXT[customer.language === 'en' ? 'en' : 'sv']
  const isReminder = statement.kind === 'reminder'
  const cur = statement.currency
  // The app's own accent color (explicit choice) wins; otherwise the company's invoice colors from
  // Accounted: primary for title, rules, total and box, accent for the quiet labels.
  const brand = company.brand ?? null
  const accent = rgbOf(company.accent)
  const primary = accent ?? rgbOf(brand?.primaryColor)
  const muted = rgbOf(brand?.accentColor)
  const tone = muted ? { rgb: muted } : { gray: 0.4 }
  const headerText = brand?.headerText ?? ''
  const footerText = brand?.footerText ?? ''
  const SURFACE = '0.961 0.961 0.949'
  const CW = W - 2 * M
  // Same geometry as Accounted's invoice: footer zone at the bottom, the payment area (150pt) above it.
  const FOOT_TOP = H - 66
  const AREA_H = 150
  const AREA_TOP = FOOT_TOP - 12 - AREA_H
  const CONTENT_BOTTOM = AREA_TOP - 16
  const pages = []
  let page = new Page()
  pages.push(page)
  const newPage = () => {
    page = new Page()
    pages.push(page)
    return 70
  }
  const cityLine = (o) => [o.postalCode, o.city].filter(Boolean).join(' ')

  // Identity band: logo (or the company name) left, title and number right
  let bandY = 30
  if (logo) {
    const scale = Math.min(220 / logo.width, 60 / logo.height)
    page.image('Im1', M, bandY, logo.width * scale, logo.height * scale)
  } else {
    page.text(M, bandY + 18, company.name ?? '', { size: 15, bold: true })
  }
  const title = (isReminder ? t.reminder : t.invoice).toUpperCase()
  page.text(W - M, bandY + 20, title, { size: 22, bold: true, align: 'right', rgb: primary })
  page.text(W - M, bandY + 36, `${t.number} ${number}`, { size: 9.5, align: 'right', ...tone })
  if (headerText) page.text(W - M, bandY + 50, headerText, { size: 8.5, align: 'right', ...tone })

  // Three columns: dates, seller, buyer
  const c1 = M
  const c2 = M + CW / 3
  const c3 = M + (2 * CW) / 3
  let y = 118
  page.text(c1, y, t.date, { size: 7.5, ...tone })
  page.text(c1, y + 11, issueDate, { size: 9, bold: true })
  page.text(c1, y + 30, t.payBy, { size: 7.5, ...tone })
  page.text(c1, y + 41, statement.payBy, { size: 9, bold: true })
  let ys = y
  page.text(c2, ys, t.from, { size: 7.5, ...tone }); ys += 11
  page.text(c2, ys, company.name ?? '', { size: 9, bold: true }); ys += 11
  for (const l of [company.address, cityLine(company), company.email, company.phone && `${t.phone} ${company.phone}`, company.website]) {
    if (l) { page.text(c2, ys, l, { size: 9 }); ys += 11 }
  }
  let yb = y
  page.text(c3, yb, t.to, { size: 7.5, ...tone }); yb += 11
  page.text(c3, yb, customer.name, { size: 9, bold: true }); yb += 11
  for (const l of [customer.address, cityLine(customer), customer.orgNumber && `${t.orgNo} ${customer.orgNumber}`]) {
    if (l) { page.text(c3, yb, l, { size: 9 }); yb += 11 }
  }
  y = Math.max(ys, yb, y + 52) + 22

  // Table
  const showInterest = statement.totals.interest > 0
  const col = showInterest
    ? { inv: M, date: M + 95, due: M + 190, days: M + 335, int: M + 415, amt: W - M }
    : { inv: M, date: M + 120, due: M + 230, days: M + 390, int: 0, amt: W - M }
  const head = (p, yy) => {
    const h = { size: 7, ...tone }
    p.text(col.inv, yy, t.invNo.toUpperCase(), h)
    p.text(col.date, yy, t.invDate.toUpperCase(), h)
    p.text(col.due, yy, t.due.toUpperCase(), h)
    p.text(col.days, yy, t.days.toUpperCase(), { ...h, align: 'right' })
    if (showInterest) p.text(col.int, yy, t.interest.toUpperCase(), { ...h, align: 'right' })
    p.text(col.amt, yy, t.remaining.toUpperCase(), { ...h, align: 'right' })
    p.line(M, yy + 6, W - M, yy + 6, 0.75, 0.1)
  }
  head(page, y)
  y += 22
  for (const l of statement.lines) {
    if (y > FOOT_TOP - 30) {
      y = newPage()
      head(page, y)
      y += 22
    }
    page.text(col.inv, y, l.number, { size: 9 })
    page.text(col.date, y, l.invoiceDate ?? '', { size: 9 })
    page.text(col.due, y, l.dueDate, { size: 9 })
    if (l.daysOverdue > 0) page.text(col.days, y, String(l.daysOverdue), { size: 9, align: 'right' })
    if (showInterest && l.interest > 0) page.text(col.int, y, fmt(l.interest, cur), { size: 9, align: 'right' })
    page.text(col.amt, y, fmt(l.remaining, cur), { size: 9, align: 'right' })
    page.line(M, y + 6, W - M, y + 6, 0.4, 0.88)
    y += 17
  }

  // Totals and notes must end above the payment area on the last page
  const tt = statement.totals
  const totalRows = 1 + (isReminder ? (tt.interest > 0 ? 1 : 0) + (tt.fee > 0 && cur === 'SEK' ? 1 : 0) + (tt.notDue > 0 ? 1 : 0) : 0) + (cur !== 'SEK' && tt.fee > 0 ? 1 : 0)
  const need = 14 + totalRows * 14 + 30 + (message.trim() ? 14 : 0) + 14
  if (y + need > CONTENT_BOTTOM) y = newPage()
  y += 12
  const tx = W - M - 250
  const row = (label, value, opts = {}) => {
    page.text(tx, y, label, { size: 9, ...tone })
    page.text(W - M, y, value, { size: 9, align: 'right', gray: opts.gray ?? 0 })
    y += 14
  }
  if (isReminder) {
    row(t.overdue, fmt(tt.overdue, cur))
    if (tt.interest > 0) row(t.interestTotal, fmt(tt.interest, cur))
    if (tt.fee > 0 && cur === 'SEK') row(statement.feeMode === 'per_invoice' ? t.feePer : t.fee, fmt(tt.fee, 'SEK'))
    if (tt.notDue > 0) row(t.notDue, fmt(tt.notDue, cur), { gray: 0.4 })
  } else {
    row(t.allOpen, fmt(tt.invoices, cur))
  }
  page.line(tx, y - 5, W - M, y - 5, 0.75, 0.1)
  y += 9
  page.text(tx, y, isReminder ? t.payNow : t.payAll, { size: 11, bold: true })
  page.text(W - M, y, fmt(tt.pay, cur), { size: 11, bold: true, align: 'right' })
  y += 16
  if (cur !== 'SEK' && tt.fee > 0) row(t.feeSek, fmt(tt.fee, 'SEK'))
  y += 8
  if (message.trim()) { page.text(M, y, message.trim().slice(0, 140), { size: 9 }); y += 14 }
  page.text(M, y, isReminder ? t.noteReminder : t.noteInvoice, { size: 8, ...tone })

  // Payment area: grey surface at the bottom of the last page, amount left, rows in the middle, Swish QR right
  const swish = swishForDocument(payment, { currency: cur, amount: tt.pay, number })
  const qr = swish ? encodeQr(swish) : null
  page.fillRect(M, AREA_TOP, CW, AREA_H, SURFACE)
  page.text(M + 14, AREA_TOP + 22, t.payment.toUpperCase(), { size: 7, bold: true })
  page.text(M + 14, AREA_TOP + 40, isReminder ? t.payNow : t.payAll, { size: 7.5, ...tone })
  page.text(M + 14, AREA_TOP + 60, fmtPlain(tt.pay), { size: 17, bold: true })
  page.text(M + 14, AREA_TOP + 73, cur, { size: 7.5, ...tone })
  page.text(M + 14, AREA_TOP + 100, t.payBy, { size: 7.5, ...tone })
  page.text(M + 14, AREA_TOP + 112, statement.payBy, { size: 9.5, bold: true })
  const QR_PT = 96
  const rowsX = M + 14 + 132
  const rowsRight = qr ? W - M - 14 - QR_PT - 14 : W - M - 14
  const rows = []
  for (const l of company.paymentLines ?? []) {
    const bic = /^(.*?)\s{2}BIC: (.+)$/.exec(l)
    const parts = bic ? [bic[1], `BIC/SWIFT: ${bic[2]}`] : [l]
    for (const part of parts) {
      const i = part.indexOf(': ')
      rows.push(i > 0 ? { label: part.slice(0, i), value: part.slice(i + 2) } : { label: '', value: part })
    }
  }
  rows.push({ label: ocr ? 'OCR' : t.message, value: ocr ?? number, bold: true })
  let ry = AREA_TOP + 30
  for (const r of rows.slice(0, 8)) {
    if (r.label) page.text(rowsX, ry, r.label, { size: 8.5, ...tone })
    page.text(r.label ? rowsRight : rowsX, ry, r.value, { size: 8.5, bold: r.bold, align: r.label ? 'right' : 'left' })
    page.line(rowsX, ry + 4.5, rowsRight, ry + 4.5, 0.5, 0.85)
    ry += 16
  }
  if (qr) {
    const qx = W - M - 14 - QR_PT
    const qy = AREA_TOP + 14
    const QUIET = 2
    const mod = QR_PT / (qr.size + 2 * QUIET)
    page.fillRect(qx, qy, QR_PT, QR_PT, '1 1 1')
    page.qr(qr.modules, qx + QUIET * mod, qy + QUIET * mod, mod)
    page.text(qx + QR_PT / 2, qy + QR_PT + 12, t.swishScan, { size: 7, align: 'center', ...tone })
  }

  // Running header on pages 2+, footer with page numbers on every page, watermark behind the content
  const total = pages.length
  const statutory = [
    company.name, company.address, cityLine(company),
    company.orgNumber && `${t.orgNo} ${company.orgNumber}`,
    company.vatNumber && `${t.vat} ${company.vatNumber}`,
    company.fSkatt && t.fSkatt,
  ].filter(Boolean).join(' · ')
  pages.forEach((p, i) => {
    if (i > 0) {
      p.text(M, 44, [company.name, `${isReminder ? t.reminder : t.invoice} ${number}`, customer.name].filter(Boolean).join(' · '), { size: 7.5, ...tone })
      p.line(M, 50, W - M, 50, 0.5, 0.88)
    }
    p.line(M, FOOT_TOP, W - M, FOOT_TOP, 0.5, 0.88)
    if (footerText) p.text(M, FOOT_TOP + 12, footerText, { size: 7, ...tone })
    p.text(M, FOOT_TOP + (footerText ? 22 : 12), statutory, { size: 7, ...tone })
    p.text(W - M, FOOT_TOP + (footerText ? 22 : 12), `${t.page} ${i + 1} / ${total}`, { size: 7, align: 'right', ...tone })
  })
  if (preview) {
    pages.forEach((p) => {
      const w = new Page()
      w.text(W / 2, 520, 'FÖRHANDSVISNING', { size: 44, align: 'center', gray: 0.88 })
      p.ops.unshift(...w.ops)
    })
  }
  return assemble(pages, logo)
}

function assemble(pages, logo = null) {
  const objs = []
  const add = (s) => objs.push(s) // 1-based index = objs.length
  const imgObj = 5 + pages.length * 2 // first object after the pages
  add('<< /Type /Catalog /Pages 2 0 R >>')
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  const xobjects = logo ? ` /XObject << /Im1 ${imgObj} 0 R >>` : ''
  pages.forEach((p, i) => {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects} >> /Contents ${6 + i * 2} 0 R >>`)
    const body = p.stream()
    add(`<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`)
  })
  const binary = new Map() // object index (0-based) to raw stream bytes
  if (logo) {
    const filter = logo.kind === 'jpeg' ? '/DCTDecode' : '/FlateDecode'
    const mask = logo.alpha ? ` /SMask ${imgObj + 1} 0 R` : ''
    binary.set(objs.length, { dict: `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace ${logo.colorSpace} /BitsPerComponent 8 /Filter ${filter}${mask} /Length ${logo.data.length} >>`, bytes: logo.data })
    add('')
    if (logo.alpha) {
      binary.set(objs.length, { dict: `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.alpha.length} >>`, bytes: logo.alpha })
      add('')
    }
  }
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
  let size = chunks[0].length
  const offsets = []
  const push = (b) => { chunks.push(b); size += b.length }
  objs.forEach((o, i) => {
    offsets.push(size)
    const bin = binary.get(i)
    if (bin) {
      push(Buffer.from(`${i + 1} 0 obj\n${bin.dict}\nstream\n`, 'latin1'))
      push(bin.bytes)
      push(Buffer.from('\nendstream\nendobj\n', 'latin1'))
    } else push(Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1'))
  })
  const xref = size
  let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  offsets.forEach((o) => (tail += `${String(o).padStart(10, '0')} 00000 n \n`))
  tail += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  push(Buffer.from(tail, 'latin1'))
  return Buffer.concat(chunks)
}
