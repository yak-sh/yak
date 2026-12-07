/** Markup that follows the opening document, or replaces a marker in it. */
export type Stage = {
  marker?: string
  contents: Promise<string>
}

/** A page whose opening markup is sent while the rest is being drawn. A
 * streamed one says `no-transform`: an edge that compresses it holds what it
 * has until the stream ends (Cloudflare's brotli kept a sign-in card's code
 * box back until its letter had gone, T-3196), so nothing would show before
 * the last of it. A cancelled navigation leaves no writer waiting on the
 * browser. */
export let staged = (
  open: string,
  close: string,
  later?: Stage,
  init: ResponseInit = {},
): Response => {
  if (!later) return new Response(open + close, init)
  if (later.marker) {
    let at = open.indexOf(later.marker)
    if (at >= 0) {
      close = open.slice(at + later.marker.length) + close
      open = open.slice(0, at)
    }
  }
  let bytes = new TextEncoder()
  let end = later.contents.then((html) => html + close, () => close)
  let headers = new Headers(init.headers)
  let cache = headers.get('cache-control')
  headers.set(
    'cache-control',
    cache ? `${cache}, no-transform` : 'no-transform',
  )
  let body = new ReadableStream<Uint8Array>({
    async start(body) {
      body.enqueue(bytes.encode(open))
      let last = await end
      try {
        body.enqueue(bytes.encode(last))
        body.close()
      } catch {
        // The reader cancelled before the rest arrived.
      }
    },
  })
  return new Response(body, { ...init, headers })
}
