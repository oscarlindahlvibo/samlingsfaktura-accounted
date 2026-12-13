import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodeQr, rsRemainder, formatBits } from '../lib/qr.mjs'
import { normaliseSwish, isValidSwish, swishPayload, paymentFromSettings, paymentLines, swishForDocument } from '../lib/payment.mjs'
import { renderPdf } from '../lib/pdf.mjs'
import { buildStatement, DEFAULT_SETTINGS } from '../lib/statement.mjs'
import { addDays, today } from '../lib/money.mjs'
import { startFakeAccounted, startApp } from './helpers.mjs'

const statement = (currency = 'SEK') => buildStatement({
  customerId: 'c', isConsumer: false, kind: 'reminder', currency,
  invoices: [{ number: 'F-1', invoiceDate: addDays(today(), -40), dueDate: addDays(today(), -10), remaining: 100, currency }],
  asOf: today(), payBy: addDays(today(), 10), settings: DEFAULT_SETTINGS,
})
const customer = { name: 'K AB', language: 'sv' }
const GOOD = { bankgiro: '999-9996', plusgiro: null, swish: '1231234567', iban: 'SE4550000000058398257466', bic: 'SWEDSESS', invoice_show_bankgiro: true, invoice_show_plusgiro: true, invoice_show_swish: true, invoice_payment_accounts: {} }

test('QR: sizes follow the version, finder patterns are in place', () => {
  const q = encodeQr('C1231234567;100.00;SF-00001;0')
  assert.equal(q.version, 3)
  assert.equal(q.size, 29)
  for (const [ox, oy] of [[0, 0], [q.size - 7, 0], [0, q.size - 7]]) {
    for (let i = 0; i < 7; i++) {
      assert.equal(q.modules[oy][ox + i], true)
      assert.equal(q.modules[oy + 6][ox + i], true)
      assert.equal(q.modules[oy + i][ox], true)
      assert.equal(q.modules[oy + i][ox + 6], true)
    }
    assert.equal(q.modules[oy + 3][ox + 3], true)
    assert.equal(q.modules[oy + 1][ox + 1], false)
  }
  assert.equal(encodeQr('A').version, 1)
  assert.throws(() => encodeQr('x'.repeat(200)), /too long/)
})

test('QR: Reed-Solomon codeword plus remainder divides to zero, format bits are BCH protected', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17]
  const ec = rsRemainder(data, 10)
  assert.deepEqual(rsRemainder([...data, ...ec], 10), new Array(10).fill(0))
  // Known format information for level M with masks 0, 4 and 5 (from the QR specification table)
  assert.equal(formatBits(0).toString(2).padStart(15, '0'), '101010000010010')
  assert.equal(formatBits(4).toString(2).padStart(15, '0'), '100010111111001')
  assert.equal(formatBits(5).toString(2).padStart(15, '0'), '100000011001110')
})

test('Swish numbers: normalised, validated, payload matches the Accounted format', () => {
  assert.equal(normaliseSwish('123 123 45 67'), '1231234567')
  assert.equal(normaliseSwish('+46 70 123 45 67'), '0701234567')
  assert.equal(normaliseSwish('abc'), '')
  assert.ok(isValidSwish('1231234567') && isValidSwish('0701234567'))
  assert.ok(!isValidSwish('12345') && !isValidSwish('0801234567'))
  assert.equal(swishPayload('1231234567', 9938, 'SF-00001'), 'C1231234567;9938.00;SF-00001;0')
  assert.equal(swishPayload('1231234567', 60.255, 'a;b'), 'C1231234567;60.26;a b;0')
  assert.equal(swishPayload('1231234567', 0, 'x'), null)
  assert.equal(swishPayload('nope', 10, 'x'), null)
})

test('settings: SEK uses the top-level fields, other currencies only their own account, display flags respected', () => {
  const p = paymentFromSettings(GOOD)
  assert.equal(p.bankgiro, '999-9996')
  assert.deepEqual(paymentLines(p), ['Bankgiro: 999-9996', 'Swish: 1231234567', 'IBAN: SE4550000000058398257466  BIC: SWEDSESS'])
  assert.equal(paymentFromSettings(GOOD, 'EUR'), null)
  const eur = paymentFromSettings({ ...GOOD, invoice_payment_accounts: { EUR: { iban: 'FI2112345600000785', bic: 'NDEAFIHH' } } }, 'EUR')
  assert.deepEqual(paymentLines(eur), ['IBAN: FI2112345600000785  BIC: NDEAFIHH'])
  const hidden = paymentFromSettings({ ...GOOD, invoice_show_bankgiro: false, invoice_show_swish: false })
  assert.equal(hidden.bankgiro, '')
  assert.ok(!paymentLines(hidden).some((l) => l.startsWith('Swish') || l.startsWith('Bankgiro')))
  assert.equal(swishForDocument(hidden, { currency: 'SEK', amount: 10, number: 'x' }), null)
  assert.equal(paymentFromSettings({}), null)
  assert.equal(paymentFromSettings(null), null)
})

test('Swish QR only for SEK with a valid number and an amount to pay', () => {
  const p = paymentFromSettings(GOOD)
  assert.equal(swishForDocument(p, { currency: 'SEK', amount: 160, number: 'SF-00001' }), 'C1231234567;160.00;SF-00001;0')
  assert.equal(swishForDocument(p, { currency: 'EUR', amount: 160, number: 'SF-00001' }), null)
  assert.equal(swishForDocument(p, { currency: 'SEK', amount: 0, number: 'SF-00001' }), null)
  assert.equal(swishForDocument(null, { currency: 'SEK', amount: 5, number: 'x' }), null)
})

test('PDF: the QR is drawn as black modules only when Swish applies', () => {
  const company = { name: 'Demo AB', paymentLines: paymentLines(paymentFromSettings(GOOD)) }
  const withQr = renderPdf({ number: 'SF-00001', statement: statement(), customer, company, payment: paymentFromSettings(GOOD), issueDate: today() }).toString('latin1')
  assert.match(withQr, /0 0 0 rg [\d.]+ [\d.]+ [\d.]+ [\d.]+ re f/)
  assert.ok(withQr.includes('(Bankgiro)') && withQr.includes('(999-9996)') && withQr.includes('Skanna f') && withQr.includes('med Swish)'))
  const without = renderPdf({ number: 'SF-00001', statement: statement(), customer, company, payment: { ...paymentFromSettings(GOOD), showSwish: false }, issueDate: today() }).toString('latin1')
  assert.doesNotMatch(without, /0 0 0 rg [\d.]+ [\d.]+ [\d.]+ [\d.]+ re f/)
  assert.ok(!without.includes('med Swish)'))
})

test('app: payment details and Swish QR come from Accounted; falls back to the typed text when settings fail', async () => {
  const fake = await startFakeAccounted({ settings: GOOD })
  const app = await startApp(fake.url)
  try {
    await app.api('/api/connect', { baseUrl: fake.url, apiKey: 'gnubok_sk_test' })
    const p = await app.api('/api/preview', { customerId: 'c1', currency: 'SEK', kind: 'reminder' })
    assert.equal(p.json.data.payment.source, 'accounted')
    assert.equal(p.json.data.payment.swishQr, true)
    assert.ok(p.json.data.payment.lines.includes('Bankgiro: 999-9996'))
    const made = await app.api('/api/create', { customerId: 'c1', currency: 'SEK', kind: 'reminder', fingerprint: p.json.data.statement.fingerprint })
    const pdf = readFileSync(join(app.dataDir, 'pdfs-co-1', `${made.json.data.document.number}.pdf`)).toString('latin1')
    assert.ok(pdf.includes('(Bankgiro)') && pdf.includes('(999-9996)') && pdf.includes('med Swish)'))
    const eur = await app.api('/api/preview', { customerId: 'c2', currency: 'EUR', kind: 'reminder' })
    assert.equal(eur.json.data.payment.source, 'manual') // no EUR account: the typed text is used, no QR
    assert.equal(eur.json.data.payment.swishQr, false)
  } finally { fake.server.close(); app.server.close() }

  const broken = await startFakeAccounted() // the settings tool answers with an error
  const app2 = await startApp(broken.url)
  try {
    await app2.api('/api/connect', { baseUrl: broken.url, apiKey: 'gnubok_sk_test' })
    await app2.api('/api/settings', { settings: {}, company: { payment: 'Bankgiro: 999-9999' } }, 'PUT')
    const p = await app2.api('/api/preview', { customerId: 'c1', currency: 'SEK', kind: 'reminder' })
    assert.equal(p.json.data.payment.source, 'manual')
    assert.ok(p.json.data.payment.error)
    const made = await app2.api('/api/create', { customerId: 'c1', currency: 'SEK', kind: 'reminder', fingerprint: p.json.data.statement.fingerprint })
    const pdf = readFileSync(join(app2.dataDir, 'pdfs-co-1', `${made.json.data.document.number}.pdf`)).toString('latin1')
    assert.ok(pdf.includes('(Bankgiro)') && pdf.includes('(999-9999)'))
    assert.ok(!pdf.includes('med Swish)'))
  } finally { broken.server.close(); app2.server.close() }
})

test('app: fee mode and interest can be chosen for one document without changing the saved settings', async () => {
  const fake = await startFakeAccounted({ settings: GOOD })
  const app = await startApp(fake.url)
  try {
    await app.api('/api/connect', { baseUrl: fake.url, apiKey: 'gnubok_sk_test' })
    const ask = (extra) => app.api('/api/preview', { customerId: 'c1', currency: 'SEK', kind: 'reminder', ...extra })
    const base = (await ask({})).json.data
    assert.ok(base.statement.totals.fee > 0)
    assert.equal(base.statement.totals.interest, 0) // interest is off in the saved settings
    const none = (await ask({ feeMode: 'none' })).json.data
    assert.equal(none.statement.totals.fee, 0)
    const interest = (await ask({ interestPercent: 10 })).json.data
    assert.ok(interest.statement.totals.interest > 0)
    assert.equal(interest.interestPercent, 10)
    assert.notEqual(none.statement.fingerprint, base.statement.fingerprint)
    assert.equal((await ask({})).json.data.statement.totals.fee, base.statement.totals.fee) // nothing was saved
    assert.equal((await ask({ feeMode: 'weekly' })).status, 400)
    assert.equal((await ask({ interestPercent: 99 })).status, 400)
  } finally { fake.server.close(); app.server.close() }
})
