import type { Item } from '@yaks/model'

// A multiple of 3 bytes encodes to base64 without padding, so the pieces
// join into the whole encoding and the bytes never sit as one binary string.
let CHUNK = 3 * 8192

/** Encode neutral media items for a provider's JSON input. */
export let dataUrl = (m: Extract<Item, { bytes: Uint8Array }>): string => {
  let pieces: string[] = []
  for (let at = 0; at < m.bytes.length; at += CHUNK) {
    pieces.push(btoa(String.fromCharCode(...m.bytes.subarray(at, at + CHUNK))))
  }
  return 'data:' + m.mediaType + ';base64,' + pieces.join('')
}
