/** Markup that follows the opening document, or replaces a marker in it. */
export type Stage = {
  marker?: string
  contents: Promise<string>
}

/** Markup stages in the order their markers appear in the document. */
export type Staging = Stage | Stage[]

/** A page whose opening markup is sent while the rest is being drawn. A
 * streamed one says `no-transform`: an edge that compresses it holds what it
 * has until the stream ends (Cloudflare's brotli kept a sign-in card's code
 * box back until its letter had gone, T-3196), so nothing would show before
 * the last of it. A cancelled navigation leaves no writer waiting on the
 * browser. */
export let staged = (
  open: string,
  close: string,
  later?: Staging,
  init: ResponseInit = {},
): Response => {
  let stages = later ? [later].flat() : []
  if (!stages.length) return new Response(open + close, init)
  let chunks = stages.map(({ marker, contents }) => {
    let at = marker ? open.indexOf(marker) : -1
    let before = at >= 0 ? open.slice(0, at) : open
    open = marker && at >= 0 ? open.slice(at + marker.length) : ''
    return { before, contents: contents.catch(() => '') }
  })
  let end = open + close
  let bytes = new TextEncoder()
  let headers = new Headers(init.headers)
  let cache = headers.get('cache-control')
  headers.set(
    'cache-control',
    cache ? `${cache}, no-transform` : 'no-transform',
  )
  let body = new ReadableStream<Uint8Array>({
    async start(body) {
      try {
        body.enqueue(bytes.encode(chunks[0].before))
        for (let [i, chunk] of chunks.entries()) {
          let after = chunks[i + 1]?.before ?? end
          body.enqueue(bytes.encode(await chunk.contents + after))
        }
        body.close()
      } catch {
        // The reader cancelled before the rest arrived.
      }
    },
  })
  return new Response(body, { ...init, headers })
}
