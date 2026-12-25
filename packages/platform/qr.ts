// QR codes for app pages, platform pages and letters, rendered without a DOM
// or I/O.
import { encode } from 'uqr'
import { png } from '@yaks/blob/png'
import { esc } from '@yaks/html/escape'

/**
 * `text` as an inline SVG, with `label` as its accessible name. Dark modules
 * are drawn as runs in one path; the white quiet zone reads on a dark page.
 *
 * ```ts
 * import { ok } from '@yaks/testing'
 * import { qr } from './qr.ts'
 * let svg = qr('sms:+18885550100?&body=Hi', 'Scan to text')
 * ok(svg.startsWith('<svg') && svg.includes('aria-label="Scan to text"'))
 * ```
 */
export let qr = (text: string, label: string): string => {
  let { data, size } = encode(text, { ecc: 'M', border: 3 })
  let d = data.flatMap((row, y) => {
    let runs: string[] = []
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue
      let n = 1
      while (row[x + n]) n++
      runs.push(`M${x} ${y}h${n}v1h-${n}z`)
      x += n
    }
    return runs
  }).join('')
  return `<svg class="Qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${
    esc(label)
  }" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`
}

/**
 * `text` as PNG bytes, `scale` pixels a module, black on white with its quiet
 * zone: what a letter shows, since mail clients draw neither SVG nor a data
 * URI.
 *
 * ```ts
 * import { sizeOf } from '@yaks/blob'
 * import { equal } from '@yaks/testing'
 * import { qrPng } from './qr.ts'
 * equal(sizeOf(await qrPng('https://yaks.app/i/k7q2m', 4)), { w: 124, h: 124 })
 * ```
 */
export let qrPng = (
  text: string,
  scale = 8,
): Promise<Uint8Array<ArrayBuffer>> => {
  let { data, size } = encode(text, { ecc: 'M', border: 3 })
  let w = size * scale
  let px = new Uint8Array(w * w * 4).fill(255)
  for (let y = 0; y < w; y++) {
    let row = data[Math.floor(y / scale)]
    for (let x = 0; x < w; x++) {
      if (row[Math.floor(x / scale)]) {
        px.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3)
      }
    }
  }
  return png(w, w, px)
}
