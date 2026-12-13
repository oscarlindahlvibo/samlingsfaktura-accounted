/**
 * Minimal QR code encoder, no dependencies: byte mode, error correction level M, versions 1 to 6
 * (up to 106 bytes), which is plenty for a Swish payload. Returns the module matrix.
 */

// Level M per version: error correction codewords per block, then [block count, data codewords per block] groups.
const M_TABLE = {
  1: [10, [[1, 16]]],
  2: [16, [[1, 28]]],
  3: [26, [[1, 44]]],
  4: [18, [[2, 32]]],
  5: [24, [[2, 43]]],
  6: [16, [[4, 27]]],
}
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34] }

// GF(256) with the QR polynomial 0x11D
const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    EXP[i] = x
    LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]
}
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]])

function generator(degree) {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0)
    poly.forEach((c, j) => {
      next[j] ^= c
      next[j + 1] ^= gfMul(c, EXP[i])
    })
    poly = next
  }
  return poly // highest degree first, leading coefficient 1
}

/** Reed-Solomon remainder of data over the generator polynomial. */
export function rsRemainder(data, degree) {
  const gen = generator(degree)
  const rem = new Array(degree).fill(0)
  for (const byte of data) {
    const factor = byte ^ rem.shift()
    rem.push(0)
    for (let i = 0; i < degree; i++) rem[i] ^= gfMul(gen[i + 1], factor)
  }
  return rem
}

const dataCapacity = (version) => M_TABLE[version][1].reduce((a, [n, k]) => a + n * k, 0)

function buildCodewords(bytes, version) {
  const bits = []
  const put = (value, len) => { for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1) }
  put(0b0100, 4)
  put(bytes.length, 8)
  bytes.forEach((b) => put(b, 8))
  const capBits = dataCapacity(version) * 8
  put(0, Math.min(4, capBits - bits.length))
  while (bits.length % 8) bits.push(0)
  const data = []
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2))
  for (let pad = 0xec; data.length < dataCapacity(version); pad ^= 0xec ^ 0x11) data.push(pad)

  const [ecLen, groups] = M_TABLE[version]
  const blocks = []
  let at = 0
  for (const [count, size] of groups) {
    for (let i = 0; i < count; i++) {
      const block = data.slice(at, at + size)
      at += size
      blocks.push({ data: block, ec: rsRemainder(block, ecLen) })
    }
  }
  const out = []
  const maxData = Math.max(...blocks.map((b) => b.data.length))
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i])
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.ec[i])
  return out
}

/** 15 format bits for level M (00) and a mask, BCH protected and masked with 0x5412. */
export function formatBits(mask) {
  const data = (0b00 << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

function penalty(m) {
  const n = m.length
  let score = 0
  const runs = (get) => {
    for (let a = 0; a < n; a++) {
      let run = 1
      for (let b = 1; b < n; b++) {
        if (get(a, b) === get(a, b - 1)) run++
        else { if (run >= 5) score += run - 2; run = 1 }
      }
      if (run >= 5) score += run - 2
      const line = Array.from({ length: n }, (_, b) => (get(a, b) ? 1 : 0)).join('')
      for (const pat of ['10111010000', '00001011101']) {
        let i = -1
        while ((i = line.indexOf(pat, i + 1)) !== -1) score += 40
      }
    }
  }
  runs((a, b) => m[a][b])
  runs((a, b) => m[b][a])
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    const v = m[y][x]
    if (v === m[y][x + 1] && v === m[y + 1][x] && v === m[y + 1][x + 1]) score += 3
  }
  const dark = m.flat().filter(Boolean).length
  score += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10
  return score
}

/** Encode text as a QR code. Returns { size, modules } where modules[y][x] is true for a dark module. */
export function encodeQr(text) {
  const bytes = [...Buffer.from(String(text), 'utf8')]
  const version = [1, 2, 3, 4, 5, 6].find((v) => bytes.length <= dataCapacity(v) - 2)
  if (!version) throw new Error('Text too long for this QR encoder')
  const size = 17 + 4 * version
  const mod = Array.from({ length: size }, () => new Array(size).fill(false))
  const fn = Array.from({ length: size }, () => new Array(size).fill(false)) // function modules (not data)
  const setFn = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true }

  // Finder patterns with separators
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy
      if (x < 0 || y < 0 || x >= size || y >= size) continue
      const d = Math.max(Math.abs(dx), Math.abs(dy))
      setFn(x, y, d !== 2 && d !== 4)
    }
  }
  // Timing patterns
  for (let i = 8; i < size - 8; i++) { setFn(i, 6, i % 2 === 0); setFn(6, i, i % 2 === 0) }
  // Alignment patterns (skipped where they would overlap a finder)
  const pos = ALIGN[version]
  for (const cy of pos) for (const cx of pos) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === pos[pos.length - 1]) || (cx === pos[pos.length - 1] && cy === 6)) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }
  // Reserve format areas (real values are written per mask below)
  const writeFormat = (mask) => {
    const bits = formatBits(mask)
    const bit = (i) => ((bits >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) setFn(8, i, bit(i))
    setFn(8, 7, bit(6)); setFn(8, 8, bit(7)); setFn(7, 8, bit(8))
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(i))
    setFn(8, size - 8, true)
  }
  writeFormat(0)

  // Data bits in the zigzag order, two columns at a time from the right, skipping column 6
  const codewords = buildCodewords(bytes, version)
  const dataBits = []
  for (const cw of codewords) for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1)
  const cells = []
  let up = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k
      for (const x of [right, right - 1]) if (!fn[y][x]) cells.push([x, y])
    }
    up = !up
  }
  cells.forEach(([x, y], i) => { mod[y][x] = (dataBits[i] ?? 0) === 1 })

  // Pick the mask with the lowest penalty
  const base = mod.map((row) => row.slice())
  let best = null
  for (let mask = 0; mask < 8; mask++) {
    const trial = base.map((row) => row.slice())
    cells.forEach(([x, y]) => { if (MASKS[mask](x, y)) trial[y][x] = !trial[y][x] })
    for (let i = 0; i < mod.length; i++) mod[i] = trial[i]
    writeFormat(mask)
    const finished = mod.map((row) => row.slice())
    const score = penalty(finished)
    if (!best || score < best.score) best = { score, modules: finished, mask }
  }
  return { size, modules: best.modules, mask: best.mask, version }
}
