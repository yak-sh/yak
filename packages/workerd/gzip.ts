import { Duplex } from 'node:stream'
import { constants, createGzip } from 'node:zlib'

let acceptsGzip = (request: Request) => {
  // Workers normalizes Accept-Encoding before it hands the request over.
  let original = (request as Request & {
    cf?: { clientAcceptEncoding?: string }
  }).cf?.clientAcceptEncoding
  let offered = (original ?? request.headers.get('accept-encoding') ?? '')
    .toLowerCase().split(',').map((coding) => coding.trim().split(';'))
  let gzip = offered.find(([name]) => name.trim() == 'gzip') ??
    offered.find(([name]) => name.trim() == '*')
  if (!gzip) return false
  let q = gzip.slice(1).map((param) => param.trim().match(/^q\s*=\s*(.*)$/))
    .find((match) => match)
  let weight = q ? Number(q[1]) : 1
  return weight > 0 && weight <= 1
}

/** Encode one response as a gzip stream, flushing each piece while its caller
 * is still drawing the next. The Worker sends the encoded bytes as given. */
export let gzipped = (request: Request, response: Response): Response => {
  if (!response.body || response.headers.has('content-encoding')) {
    return response
  }
  let headers = new Headers(response.headers)
  let vary = headers.get('vary') ?? ''
  if (
    !vary.split(',').some((name) =>
      ['*', 'accept-encoding'].includes(name.trim().toLowerCase())
    )
  ) {
    headers.append('vary', 'Accept-Encoding')
  }
  let { status, statusText } = response
  if (!acceptsGzip(request)) {
    return new Response(response.body, { status, statusText, headers })
  }
  headers.set('content-encoding', 'gzip')
  headers.delete('content-length')
  headers.delete('etag')
  let gzip = Duplex.toWeb(createGzip({
    flush: constants.Z_SYNC_FLUSH,
    level: constants.Z_BEST_SPEED,
  })) as ReadableWritablePair<Uint8Array, Uint8Array>
  return new Response(response.body.pipeThrough(gzip), {
    status,
    statusText,
    headers,
    encodeBody: 'manual',
  } as ResponseInit)
}
