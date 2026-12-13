import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { brandFromSettings } from '../lib/payment.mjs'
import { checkLogoUrl, fetchLogo } from '../lib/logo-url.mjs'
import { demoLogoPng } from '../lib/demo.mjs'
import { renderPdf } from '../lib/pdf.mjs'
import { buildStatement, DEFAULT_SETTINGS } from '../lib/statement.mjs'
import { addDays, today } from '../lib/money.mjs'
import { startFakeAccounted, startApp } from './helpers.mjs'

const SETTINGS = {
  company_name: 'Exempelbolaget AB', org_number: '5560000001', address_line1: 'Exempelvägen 1', address_line2: null, postal_code: '11122', city: 'Stockholm',
  email: 'kontakt@example.test', phone: '08-123 45 67', website: 'https://example.test', vat_number: 'SE556000000001', f_skatt: true,
  invoice_primary_color: '#1f6f5c', invoice_accent_color: '#666666', invoice_header_text: 'Hyresavi och faktura', invoice_footer_text: 'Tack för att du betalar i tid',
  invoice_show_company_name: true, invoice_company_name_position: 'header', invoice_show_logo: true, invoice_font_family: 'Inter',
  bankgiro: '999-9996', swish: '1231234567', invoice_show_bankgiro: true, invoice_show_swish: true, invoice_payment_accounts: {},
}
const statement = () => buildStatement({
  customerId: 'c', isConsumer: false, kind: 'reminder',
  invoices: [{ number: 'F-1', invoiceDate: addDays(today(), -40), dueDate: addDays(today(), -10), remaining: 100, currency: 'SEK' }],
  asOf: today(), payBy: addDays(today(), 10), settings: DEFAULT_SETTINGS,
})
const render = (company) => renderPdf({ number: 'SF-00001', statement: statement(), customer: { name: 'K AB', language: 'sv' }, company, issueDate: today() }).toString('latin1')

test('brand: company details and branding are read, org number formatted, bad colors dropped', () => {
  const b = brandFromSettings(SETTINGS)
  assert.equal(b.name, 'Exempelbolaget AB')
  assert.equal(b.orgNumber, '556000-0001')
  assert.equal(b.address, 'Exempelvägen 1')
  assert.equal(b.fSkatt, true)
  assert.equal(b.primaryColor, '#1f6f5c')
  assert.equal(b.headerText, 'Hyresavi och faktura')
  assert.equal(b.namePosition, 'header')
  assert.equal(brandFromSettings({ ...SETTINGS, org_number: '556000-0001' }).orgNumber, '556000-0001')
  assert.equal(brandFromSettings({ ...SETTINGS, invoice_primary_color: 'red' }).primaryColor, null)
  assert.equal(brandFromSettings({ ...SETTINGS, invoice_company_name_position: 'footer' }).namePosition, 'footer')
  assert.equal(brandFromSettings({}), null)
  assert.equal(brandFromSettings(null), null)
})

test('PDF: header text, footer text, company colors and F-skatt come from the brand', () => {
  const brand = brandFromSettings(SETTINGS)
  const pdf = render({ ...brandCompany(brand), brand })
  assert.ok(pdf.includes('(Hyresavi och faktura)'))
  assert.ok(pdf.includes('Tack f'))
  assert.ok(pdf.includes('Godk') && pdf.includes('F-skatt'))
  assert.match(pdf, /0\.122 0\.435 0\.361 rg/) // the company's primary color on the title
  assert.ok(pdf.includes('Org.nr 556000-0001'))
})

test('PDF: like Accounted\'s invoice design, the name stands in the logo slot, the Fran column and the footer line', () => {
  const head = brandFromSettings(SETTINGS)
  const pdf = render({ ...brandCompany(head), brand: head })
  assert.equal(pdf.split('Exempelbolaget AB').length - 1, 3) // no logo: slot, Fran column, statutory footer
  assert.ok(pdf.includes('(SAMLINGSP')) // title in capitals
  assert.ok(pdf.includes('(Sida 1 / 1)'))
})

test('PDF: without a brand nothing changes (no color operators)', () => {
  const pdf = render({ name: 'Demo AB', orgNumber: '556000-0000' })
  assert.doesNotMatch(pdf, / rg\n/)
  assert.ok(pdf.includes('(Demo AB)'))
})

function brandCompany(b) {
  return { name: b.name, orgNumber: b.orgNumber, address: b.address, postalCode: b.postalCode, city: b.city, fSkatt: b.fSkatt }
}

test('logo address: only public https hosts', () => {
  assert.equal(checkLogoUrl('https://cdn.example.test/logo.png').hostname, 'cdn.example.test')
  for (const bad of ['http://example.test/a.png', 'https://localhost/a.png', 'https://192.168.1.5/a.png', 'https://10.0.0.1/a.png', 'https://[::1]/a.png', 'https://user:pw@example.test/a.png', 'not a url', 'https://printer.local/a.png'])
    assert.throws(() => checkLogoUrl(bad), (e) => e.status === 400, bad)
})

test('logo address: PNG and JPEG are accepted as data URLs, everything else is refused', async () => {
  const ok = (body, type = 'image/png') => async () => new Response(body, { status: 200, headers: { 'content-type': type } })
  const png = await fetchLogo('https://cdn.example.test/logo.png', ok(demoLogoPng()))
  assert.match(png, /^data:image\/png;base64,/)
  await assert.rejects(fetchLogo('https://cdn.example.test/logo.svg', ok('<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml')), /PNG or JPEG/)
  await assert.rejects(fetchLogo('https://cdn.example.test/gone.png', async () => new Response('no', { status: 404 })), /HTTP 404/)
  await assert.rejects(fetchLogo('https://cdn.example.test/big.png', async () => new Response(Buffer.alloc(10), { status: 200, headers: { 'content-length': '500000' } })), /400 KB/)
  await assert.rejects(fetchLogo('https://cdn.example.test/x.png', async () => { throw new TypeError('fetch failed', { cause: new Error('redirect') }) }), /Could not fetch/)
})

test('app: layout and company details come from Accounted and win over the typed ones; logo address saves the logo', async () => {
  const fake = await startFakeAccounted({ settings: SETTINGS })
  const app = await startApp(fake.url)
  try {
    await app.api('/api/connect', { baseUrl: fake.url, apiKey: 'gnubok_sk_test' })
    await app.api('/api/settings', { settings: {}, company: { name: 'Gammalt namn', address: 'Gamla gatan 1' } }, 'PUT')
    const p = await app.api('/api/preview', { customerId: 'c1', currency: 'SEK', kind: 'reminder' })
    assert.equal(p.json.data.payment.layout, true)
    const made = await app.api('/api/create', { customerId: 'c1', currency: 'SEK', kind: 'reminder', fingerprint: p.json.data.statement.fingerprint })
    const pdf = readFileSync(join(app.dataDir, 'pdfs-co-1', `${made.json.data.document.number}.pdf`)).toString('latin1')
    assert.ok(pdf.includes('(Exempelbolaget AB)') && !pdf.includes('Gammalt namn') && !pdf.includes('Gamla gatan'))
    assert.ok(pdf.includes('(Hyresavi och faktura)'))
    const refused = await app.api('/api/logo-from-url', { url: 'http://insecure.example.test/logo.png' })
    assert.equal(refused.status, 400)
  } finally { fake.server.close(); app.server.close() }
})
