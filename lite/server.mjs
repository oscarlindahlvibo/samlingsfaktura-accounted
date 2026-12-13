import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createClient, McpError } from './lib/mcp.mjs'
import { loadOpenInvoices, loadCustomers, attachCustomers, loadCompanies, enrichCustomer, loadSettings, bookFee, attachPdf } from './lib/accounted.mjs'
import { buildStatement } from './lib/statement.mjs'
import { renderPdf } from './lib/pdf.mjs'
import { createStore } from './lib/store.mjs'
import { today, addDays, ore } from './lib/money.mjs'
import { createDemoClient, DEMO_COMPANY } from './lib/demo.mjs'
import { ocrFor } from './lib/ocr.mjs'
import { paymentLines, swishForDocument } from './lib/payment.mjs'
import { parseImage, decodeDataUrl } from './lib/image.mjs'
import { fetchLogo } from './lib/logo-url.mjs'

const here = dirname(fileURLToPath(import.meta.url))

/** The whole app as a request handler, so tests can drive it with a fake Accounted. */
export function createApp({ dataDir, fetchImpl = fetch } = {}) {
  const realDir = dataDir ?? join(here, 'data')
  let storeDir = realDir // demo mode swaps in a throwaway folder so sample data never touches the real one
  let store = createStore(storeDir)
  let client = null // lives in memory only; the key is never written to disk
  let companies = []
  let companyId = null

  /** Aim every Accounted call, the number series, settings and history at one company. */
  function selectCompany(id) {
    const c = companies.find((x) => x.id === id)
    if (!c) throw Object.assign(new Error('Unknown company'), { status: 400 })
    companyId = id
    client.setCompany?.(id)
    store = createStore(storeDir, id)
    if (!store.state().company.name) store.saveCompany({ name: c.name, orgNumber: c.orgNumber })
  }

  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  async function groups() {
    const [raw, customers] = await Promise.all([loadOpenInvoices(client), loadCustomers(client)])
    const { invoices, skipped } = attachCustomers(raw, customers)
    const map = new Map()
    for (const inv of invoices) {
      const key = `${inv.customerId}|${inv.currency}`
      map.set(key, [...(map.get(key) ?? []), inv])
    }
    return { map, customers, skipped }
  }

  async function prepare({ customerId, currency = 'SEK', kind = 'reminder', payBy, feeMode, interestPercent }) {
    const state = store.state()
    const { map, customers } = await groups()
    const found = customers.get(customerId)
    if (!found) throw Object.assign(new Error('Customer not found'), { status: 404 })
    const customer = await enrichCustomer(client, found)
    const pay = payBy ?? addDays(today(), state.settings.payByDays)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pay) || pay < today() || pay > addDays(today(), 120)) {
      throw Object.assign(new Error('Pay-by must be between today and 120 days ahead'), { status: 400 })
    }
    // Choices made for this one document win over the saved settings.
    if (feeMode !== undefined && !['per_document', 'per_invoice', 'none'].includes(feeMode)) throw Object.assign(new Error('Invalid fee mode'), { status: 400 })
    if (interestPercent !== undefined && !(Number.isFinite(Number(interestPercent)) && Number(interestPercent) >= 0 && Number(interestPercent) <= 40)) throw Object.assign(new Error('Interest must be between 0 and 40 percent'), { status: 400 })
    const settings = {
      ...state.settings,
      ...(feeMode !== undefined ? { feeMode } : {}),
      ...(interestPercent !== undefined ? { interestPercent: Number(interestPercent) } : {}),
    }
    const statement = buildStatement({
      customerId, isConsumer: customer.isConsumer, kind, currency,
      invoices: map.get(`${customerId}|${currency}`) ?? [], asOf: today(), payBy: pay, settings,
    })
    const { payment, brand, error: paymentError } = await loadSettings(client, currency)
    return { statement, customer, state, payment, brand, paymentError, interestPercent: settings.interestPercent }
  }

  const logoFor = (state, brand = null) => {
    if (!state.company.logo || brand?.showLogo === false) return null
    try { return parseImage(decodeDataUrl(state.company.logo)) } catch { return null }
  }

  // Company details and layout come from Accounted when it answers; the logo and the accent color
  // are the app's own. Payment details likewise: the text typed under Inställningar is the fallback.
  const companyFor = (state, payment = null, brand = null) => {
    const own = state.company
    const fromAccounted = brand
      ? Object.fromEntries(['name', 'orgNumber', 'address', 'postalCode', 'city', 'email', 'phone', 'website', 'vatNumber'].filter((k) => brand[k]).map((k) => [k, brand[k]]))
      : {}
    return {
      ...own,
      ...fromAccounted,
      fSkatt: brand?.fSkatt ?? false,
      brand,
      paymentLines: payment
        ? paymentLines(payment)
        : String(own.payment ?? '').split('\n').map((s) => s.trim()).filter(Boolean),
    }
  }

  // What the preview tells the user about where the payment details and layout came from.
  const paymentInfo = (payment, paymentError, statement, brand) => ({
    source: payment ? 'accounted' : 'manual',
    lines: payment ? paymentLines(payment) : [],
    swishQr: Boolean(swishForDocument(payment, { currency: statement.currency, amount: statement.totals.pay, number: 'x' })),
    layout: Boolean(brand),
    error: paymentError,
  })

  const routes = {
    'GET /api/state': async () => ({ ...store.state(), connected: Boolean(client), demo: Boolean(client?.demo), companies, companyId }),

    'POST /api/company': async (body) => {
      requireClient()
      selectCompany(String(body.companyId ?? ''))
      return { companyId }
    },

    'POST /api/connect-demo': async () => {
      storeDir = mkdtempSync(join(tmpdir(), 'samlingsfaktura-demo-'))
      client = createDemoClient()
      companies = await loadCompanies(client)
      selectCompany(companies.find((c) => c.isDefault).id)
      store.saveCompany(DEMO_COMPANY)
      return { connected: true, demo: true }
    },

    'POST /api/connect': async (body) => {
      if (!body.apiKey || !body.baseUrl) throw Object.assign(new Error('URL and API key are required'), { status: 400 })
      const c = createClient({ baseUrl: String(body.baseUrl), apiKey: String(body.apiKey), fetchImpl })
      const list = await loadCompanies(c) // doubles as a key check
      if (list.length === 0) throw Object.assign(new Error('The key reaches no company'), { status: 400 })
      client = c
      storeDir = realDir
      companies = list
      selectCompany((list.find((x) => x.isDefault) ?? list[0]).id)
      return { connected: true, company: store.state().company, companies, companyId }
    },

    'PUT /api/settings': async (body) => {
      const company = { ...(body.company ?? {}) }
      if (company.accent) {
        if (!/^#[0-9a-fA-F]{6}$/.test(company.accent)) throw Object.assign(new Error('The accent color must be a hex color such as #1f6f5c'), { status: 400 })
      }
      if (company.logo) {
        try { parseImage(decodeDataUrl(company.logo)) } catch (err) { throw Object.assign(new Error(err.message), { status: 400 }) }
      }
      return { settings: store.saveSettings(body.settings ?? {}), company: store.saveCompany(company) }
    },

    'POST /api/logo-from-url': async (body) => {
      const logo = await fetchLogo(body.url, fetchImpl)
      store.saveCompany({ logo })
      return { logo }
    },

    'GET /api/overview': async () => {
      requireClient()
      const { map, customers, skipped } = await groups()
      const asOf = today()
      const rows = [...map.entries()].map(([key, list]) => {
        const [customerId, currency] = key.split('|')
        const c = customers.get(customerId)
        const overdue = list.filter((i) => i.dueDate < asOf)
        return {
          customerId, currency, name: c?.name ?? list[0].customerName ?? customerId, email: c?.email ?? null,
          open: list.length, overdue: overdue.length,
          total: ore(list.reduce((a, i) => a + i.remaining, 0)),
          overdueTotal: ore(overdue.reduce((a, i) => a + i.remaining, 0)),
        }
      }).sort((a, b) => b.overdue - a.overdue || b.total - a.total)
      return { rows, skipped }
    },

    'POST /api/preview': async (body) => {
      requireClient()
      const { statement, customer, payment, brand, paymentError, interestPercent } = await prepare(body)
      return { statement, customer, interestPercent, payment: paymentInfo(payment, paymentError, statement, brand) }
    },

    'POST /api/create': async (body) => {
      requireClient()
      const { statement, customer, state, payment, brand } = await prepare(body)
      if (statement.lines.length === 0) throw Object.assign(new Error('Nothing to include'), { status: 400 })
      if (statement.fingerprint !== body.fingerprint) throw Object.assign(new Error('The invoices changed since the preview. Review and try again.'), { status: 409 })
      const dup = state.documents.find((d) => d.fingerprint === statement.fingerprint && Date.now() - Date.parse(d.createdAt) < 86_400_000)
      if (dup) throw Object.assign(new Error(`An identical document (${dup.number}) was created in the last 24 hours`), { status: 409 })
      const company = companyFor(state, payment, brand)
      const row = store.addDocument({
        doc: { customerId: customer.id, customerName: customer.name, email: customer.email, kind: statement.kind, currency: statement.currency, payBy: statement.payBy, payAmount: statement.totals.pay, fee: statement.totals.fee, fingerprint: statement.fingerprint },
        render: (number, seq) => renderPdf({ number, logo: logoFor(state, brand), ocr: state.settings.showOcr ? ocrFor(seq) : null, statement, customer, company, payment, issueDate: today(), message: state.settings.message }),
      })
      return { document: row }
    },

    'POST /api/book-fee': async (body) => {
      requireClient()
      const doc = store.getDocument(body.documentId)
      if (!doc) throw Object.assign(new Error('Document not found'), { status: 404 })
      if (doc.feeBooked) throw Object.assign(new Error('The fee is already booked'), { status: 409 })
      if (!(doc.fee > 0)) throw Object.assign(new Error('The document carries no fee'), { status: 400 })
      const booked = await bookFee(client, { number: doc.number, amount: doc.fee, date: today() })
      store.updateDocument(doc.id, { feeBooked: true, feeEntryId: booked.entryId })
      let attached = false
      if (booked.entryId) {
        try {
          await attachPdf(client, { fileName: `${doc.number}.pdf`, pdf: readFileSync(store.pdfPath(doc.number)), entryId: booked.entryId, fetchImpl: client.demo ? async () => ({ ok: true, status: 200 }) : fetchImpl })
          attached = true
        } catch (err) {
          return { booked, attached, warning: `The fee is booked but the PDF could not be attached: ${err.message}` }
        }
      }
      return { booked, attached, warning: booked.entryId ? null : 'The fee is booked, but Accounted did not return the verifikat id, so the PDF was not attached.' }
    },
  }

  function requireClient() {
    if (!client) throw Object.assign(new Error('Not connected to Accounted'), { status: 401 })
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost')
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        return res.end(readFileSync(join(here, 'public', 'index.html')))
      }
      const mutating = req.method !== 'GET'
      if (mutating) {
        // Other websites must not be able to drive this local server.
        const origin = req.headers.origin
        if (origin && new URL(origin).host !== req.headers.host) return json(res, 403, { error: 'Foreign origin' })
        if (req.headers['x-samlingsfaktura'] !== '1') return json(res, 403, { error: 'Missing header' })
      }
      const pdfMatch = url.pathname.match(/^\/api\/pdf\/(SF-[^/]+|[^/]+)\.pdf$/)
      if (req.method === 'GET' && pdfMatch) {
        const p = store.pdfPath(decodeURIComponent(pdfMatch[1]))
        if (!existsSync(p) || pdfMatch[1].includes('..')) return json(res, 404, { error: 'Not found' })
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store' })
        return res.end(readFileSync(p))
      }
      if (req.method === 'POST' && url.pathname === '/api/preview-pdf') {
        requireClient()
        const body = await readBody(req)
        const { statement, customer, state, payment, brand } = await prepare(body)
        const pdf = renderPdf({ number: `${state.settings.prefix}????`, logo: logoFor(state, brand), statement, customer, company: companyFor(state, payment, brand), payment, issueDate: today(), message: state.settings.message, preview: true })
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store' })
        return res.end(pdf)
      }
      const handler = routes[`${req.method} ${url.pathname}`]
      if (!handler) return json(res, 404, { error: 'Not found' })
      const body = mutating ? await readBody(req) : {}
      return json(res, 200, { data: await handler(body) })
    } catch (err) {
      const status = err.status ?? (err instanceof McpError ? (err.details?.status === 401 || err.details?.status === 403 ? 401 : 502) : 500)
      return json(res, status, { error: err.message })
    }
  }
}

async function readBody(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 1_000_000) throw Object.assign(new Error('Body too large'), { status: 413 })
  }
  return raw ? JSON.parse(raw) : {}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 5174)
  createServer(createApp()).listen(port, '127.0.0.1', () => console.log(`Samlingsfaktura lite: http://localhost:${port}`))
}
