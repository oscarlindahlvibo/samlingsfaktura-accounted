/**
 * Fetch a company logo from a URL the user pasted (the logo of the company's own invoices is a
 * public image in Accounted's storage, but no API answer carries its address). Only https, no
 * redirects, no local or private hosts, PNG or JPEG up to 400 KB; anything else is refused.
 */
import { parseImage, MAX_LOGO_BYTES } from './image.mjs'

const fail = (message) => Object.assign(new Error(message), { status: 400 })

const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^0\./]

export function checkLogoUrl(raw) {
  let u
  try { u = new URL(String(raw).trim()) } catch { throw fail('That is not a valid address') }
  if (u.protocol !== 'https:') throw fail('The logo address must start with https://')
  if (u.username || u.password) throw fail('The logo address must not contain a login')
  const host = u.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.startsWith('[') || PRIVATE_V4.some((r) => r.test(host))) {
    throw fail('The logo address must be a public host')
  }
  return u
}

/** Returns a data URL (PNG or JPEG) after checking it can be embedded in the PDF. */
export async function fetchLogo(raw, fetchImpl = fetch) {
  const url = checkLogoUrl(raw)
  let res
  try {
    res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Accept: 'image/png,image/jpeg' } })
  } catch (err) {
    throw fail(`Could not fetch the logo: ${err.cause?.message ?? err.message}`)
  }
  if (!res.ok) throw fail(`The address answered HTTP ${res.status}`)
  if (Number(res.headers.get('content-length') ?? 0) > MAX_LOGO_BYTES) throw fail('The logo is larger than 400 KB')
  const buf = Buffer.from(await res.arrayBuffer())
  try { parseImage(buf) } catch (err) { throw fail(`${err.message}. Accounted also accepts SVG and WebP logos; those cannot be used here, upload a PNG or JPEG instead.`) }
  const mime = buf[0] === 0xff ? 'image/jpeg' : 'image/png'
  return `data:${mime};base64,${buf.toString('base64')}`
}
