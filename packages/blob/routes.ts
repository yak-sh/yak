// The public byte door. A bare SHA names the bytes as their rows say them
// now and redirects to an immutable representation; the representation fixes
// its MIME and name.
//
//   POST <at>                      the bytes, their type as `content-type` and
//                                  their name percent-encoded as `x-yak-name`
//   PUT  <at><sha>                 the same, sent to the address they hash to
//   POST <at><sha> {bytes, name, mime}
//                                  an upload in parts: where it stands,
//                                  `{part, need}`, and once nothing is
//                                  missing it is finished
//   PUT  <at><sha>/<n>             part n, `x-yak-state` the SHA-256 state the
//                                  bytes before it leave (./parts.ts)
//   GET  <at><sha>[/<eid>]         the bytes
//
// Every upload answers `{eid, attachment, url, mime, bytes}`, and `w` and `h`
// for a picture: the address to point a row at, the use naming it
// (./upload.ts), and where to read it.
//
// The address is the name, which is what makes an upload a PUT: the same
// file sent twice, by two people or by one client retrying, is one stored
// object and one row, and bytes that do not hash to the address they were
// sent to are refused. Every call of an upload in parts is safe to send
// again too, so a page that lost its connection, or its tab, asks where it
// stands and sends what is missing.
//
// Who may upload is the graph's question, never a second one these endpoints
// ask. An upload first runs its rows against the graph as a check, so
// whatever refuses that write refuses the upload, and a server with an upload
// policy writes it as a rule like any other. What is left over is what only
// the server knows, and those are its options: where the bytes live
// (`store`), how large one may be (`limit`), what it takes (`accepts`), the
// room it has (`room`), its bucket's uploads in parts (`parts`) and the words
// its rows speak (`naming`).
//
// The read is fenced by ./serve.ts.

import { line } from '@yaks/query'
import {
  type Authenticate,
  fault,
  json,
  refuse,
  type Route,
  signed,
} from '@yaks/api'
import { Pending } from '@yaks/api/log'
import type { Bundle, Taken } from '@yaks/graph'
import { Stale, status } from '@yaks/graph/errors'
import { mediaType } from './content_type.ts'
import { contentType } from './identify.ts'
import { mimeOf } from './mime.ts'
import { type Objects, sliceOf } from './object.ts'
import { Gone, type Multipart, parts as inParts, Wrong } from './parts.ts'
import {
  addressed,
  type Representation,
  representation,
  represents,
} from './representation.ts'
import { type Served, served, servedOpen, servedVia } from './serve.ts'
import type { Blobs } from './store.ts'
import { bodyOf, HEAD } from './stream.ts'
import {
  admit,
  admitted,
  artifacts,
  described,
  type File,
  type Read,
  roomFor,
  SCOPE,
  servable,
  settled,
  Untaken,
  type Upload,
  useOf,
} from './upload.ts'

/** The path the doors answer under where a configuration names none. */
export let PREFIX = '/blob/'

/** The largest upload accepted when the configuration sets no `limit`. */
export let LIMIT = 25 * 1024 * 1024

/** The size of each part an upload in parts goes up in but the last,
 * measured from a box and from a Worker (T-124790). At least 5 MiB, the least
 * R2 takes. */
export let PART = 8 * 1024 * 1024

/** A graph as this door reads and writes it. */
export type Rows = {
  read: Read
  apply: (
    bundles: Bundle[],
    opts: { check?: boolean; trusted?: boolean },
  ) => Bundle[] | Promise<Bundle[]>
}

/** Where uploads in parts go (./parts.ts): the bucket by name and its
 * multipart uploads, the prefix its objects are kept under (the store's), and
 * the prefix of the ledger of uploads under way. */
export type InParts = {
  objects: Objects
  bucket: Multipart
  prefix: string
  ledger: string
  /** the size of every part but the last (default {@link PART}) */
  part?: number
}

/** The options a configuration passes to this plugin. */
export type Options = Omit<Upload, 'store'> & {
  /** the path the doors answer under (default {@link PREFIX}) */
  at?: string
  /** uploads in parts, where the store's bucket takes them */
  parts?: InParts
  /** Let a host incorporate its pending record into the upload transaction. */
  finish?: (request: Request, file: File) => Promise<File>
  /** Whether the representation `eid` of the bytes at `sha` is served, where
   * a host keeps that answer nearer than its graph (default {@link servable}
   * of the graph). */
  served?: (sha: string, eid: string) => Promise<Representation | null>
  /** The bytes at `sha` answering `seek`, a GET or HEAD and its range, where
   * a host reads them through a cache (default: from the store). */
  bytes?: (seek: Request, sha: string) => Promise<Response>
  /** A named byte range in an object shared by several immutable files. */
  slice?: (read: Read, sha: string) => Promise<Slice | null>
  /** A host's alternate representation, served after the original is authorized. */
  variant?: (
    request: Request,
    sha: string,
    source: Served,
    read: (request: Request) => Promise<Response | null>,
  ) => Promise<Response | null>
  /** Put the bytes at `sha` back from wherever the host keeps a copy, when
   * its rows name them and they are missing: whether it did. A restored file
   * is asked for again once, and answers as if never lost. */
  restore?: (sha: string) => Promise<boolean>
  /** Let a host report and render a file whose rows exist but whose bytes do not. */
  missing?: (request: Request, error: MissingBlob, answer: Response) => Response
  /** Let a host render an unavailable read for its client. */
  unavailable?: (request: Request, error: unknown, answer: Response) => Response
  /** what the host adds to the failures this door reports */
  tags?: Record<string, string>
  /** Hold work past the answer (a Worker's `waitUntil`), so a read keeps the
   * representation its rows fix without waiting on the write; without it
   * the door waits. */
  keep?: (work: Promise<void>) => void
}

export type Slice = {
  object: string
  offset: number
  size: number
  mime: string
}

// A refusal in the JSON shape every other endpoint here uses (@yaks/api),
// with the door's word for it.
let no = (
  error: string,
  message: string,
  status: number,
  code?: string,
): Response => json({ error, message, ...code ? { code } : {} }, status)

let missing = () =>
  no('NotFound', 'no object at that address', 404, 'no_such_file')

export class MissingBlob extends Error {
  constructor(public sha: string, public mime: string | null | undefined) {
    super(`missing blob ${sha}`)
  }
}

let UNKNOWN = 'application/octet-stream'

// What an upload calls its bytes, percent-encoded since a header is ASCII and
// a file's name is not (@yaks/platform/client.js encodes it).
let nameOf = (sent: unknown): string => {
  let name = typeof sent == 'string' ? sent : ''
  try {
    return decodeURIComponent(name).slice(0, 200)
  } catch {
    return name.slice(0, 200)
  }
}

// What an upload says its bytes are, as a media type and nothing else, or
// what its name says. The parameters are dropped and the shape is validated
// because this string is written into a response header every time the
// object is read back.
let typeOf = (declared: unknown, name: string): string => {
  let mime = mediaType(typeof declared == 'string' ? declared : '')
  return mime == UNKNOWN ? mediaType(mimeOf(name)) : mime
}

/** The doors, answering under `options.at` (default {@link PREFIX}), over
 * the host's artifact store, else its blob store. Building a store a
 * configuration names is the host's (./backend.ts), so a host without files,
 * a Worker, never loads the filesystem (./file.ts). */
export let routes = (
  host: { blobs?: Blobs; graph: Rows; who?: Authenticate; artifacts?: Blobs },
  options: Options = {},
): Route[] => {
  let store = host.artifacts ?? host.blobs
  if (!store) {
    console.warn('@yaks/blob: no door — the host keeps no bytes')
    return []
  }
  let at = options.at ?? PREFIX
  let upload: Upload = { ...options, store, limit: options.limit ?? LIMIT }
  let naming = options.naming ?? artifacts
  let scope = options.scope ?? SCOPE
  let read: Read = (query) => host.graph.read(query as Taken)
  let where = (request: Request) => `${request.method} ${PREFIX}*`
  let finish = (request: Request, file: File) =>
    options.finish ? options.finish(request, file) : file

  // The address and the rest of the path below `at`.
  let below = (request: Request) =>
    new URL(request.url).pathname.slice(at.length).split('/')

  // Rows written as whoever `host.who` reports is calling, so an upload is
  // attributed the way a write through `/apply` beside it is. Fresh rows each
  // time: `apply` reads and writes the bundles it is given, so the check's
  // must not be the write's. A write the store's log keeps (@yaks/api/log
  // `Pending`) lands when the store recovers, so the upload has not failed.
  let writer = async (request: Request) => {
    let actor = await host.who?.(request) ?? null
    let as = (rows: Bundle[]) => signed(structuredClone(rows), actor)
    return {
      check: (rows: Bundle[]) =>
        host.graph.apply(as(rows), { check: true, trusted: true }),
      write: async (rows: Bundle[]) => {
        try {
          await host.graph.apply(as(rows), { trusted: true })
        } catch (e) {
          if (!(e instanceof Pending)) throw e
        }
      },
    }
  }

  // What every upload answers.
  let answer = (file: File) => {
    let url = `${at}${file.path}`
    let response = json({
      eid: file.sha,
      attachment: file.use,
      url,
      mime: file.mime,
      bytes: file.bytes,
      ...file.size,
    })
    response.headers.set('location', url)
    return response
  }

  // Bytes sent whole, streamed as they arrive: the address the caller
  // states, or none.
  let whole = async (request: Request, sha?: string) => {
    let body = bodyOf(request)
    if (body.size === 0 && !sha) {
      return no('Refused', 'an upload is some bytes', 400, 'no_bytes')
    }
    let staged = await admitted(upload, body)
    try {
      if (!staged.size && !sha) {
        return no('Refused', 'an upload is some bytes', 400, 'no_bytes')
      }
      if (sha && staged.sha != sha) {
        return no(
          'Refused',
          `these bytes address ${staged.sha}`,
          400,
          'refused',
        )
      }
      let name = nameOf(request.headers.get('x-yak-name'))
      let as = await writer(request)
      let file = await settled(
        read,
        upload,
        staged,
        typeOf(request.headers.get('content-type'), name),
        name,
        as.check,
        (file) => finish(request, file),
      )
      await as.write(file.bundles)
      return answer(file)
    } finally {
      await staged.drop()
    }
  }

  // An upload in parts, where its bucket takes them.
  let placed = (sha: string) => {
    let p = options.parts
    return p && {
      key: p.prefix + sha,
      up: inParts(p.objects, p.bucket, {
        key: p.prefix + sha,
        sha,
        ledger: p.ledger,
        part: p.part ?? PART,
      }),
    }
  }
  let unparted = () =>
    no('Unsupported', 'this door takes no uploads in parts', 501, 'no_parts')

  let begun = async (request: Request, sha: string) => {
    let said = await request.json().catch(() => ({})) as Record<
      string,
      unknown
    >
    let bytes = Number(said.bytes)
    if (!(Number.isInteger(bytes) && bytes > 0)) {
      return no('Refused', 'an upload says how many bytes', 400, 'no_bytes')
    }
    admit(upload, bytes)
    await roomFor(upload, sha, bytes)
    let going = placed(sha)
    if (!going) return unparted()
    let { part, need, whole } = await going.up.post(bytes)
    if (!whole) return json({ part, need })
    let name = nameOf(said.name)
    let file = await finish(
      request,
      await described(
        read,
        upload,
        sha,
        whole.head,
        typeOf(said.mime, name),
        name,
        whole.bytes,
      ),
    )
    // A completed upload remains recoverable if admission refuses its row.
    let as = await writer(request)
    admit(upload, whole.bytes, file.mime)
    await as.check(file.bundles)
    await as.write(file.bundles)
    return answer(file)
  }

  let part = async (request: Request, sha: string, n: string) => {
    let going = placed(sha)
    if (!going) return unparted()
    if (!/^[1-9][0-9]*$/.test(n)) return missing()
    await going.up.put(
      Number(n),
      request.body ?? new Response('').body!,
      Number(request.headers.get('content-length') ?? NaN),
      request.headers.get('x-yak-state') ?? undefined,
    )
    return json({ n: Number(n) })
  }

  let writing =
    (handle: (request: Request) => Promise<Response>) =>
    async (request: Request) => {
      try {
        return await handle(request)
      } catch (e) {
        if (e instanceof Untaken) {
          return no('Untaken', e.message, e.status, e.code)
        }
        if (e instanceof Gone) {
          return no('Gone', e.message, 409, 'upload_gone')
        }
        if (e instanceof Wrong) return no('Refused', e.message, 400, 'refused')
        return refuse(e, request, options.tags)
      }
    }

  // The first bytes at `sha`, all a type is read off: only those are read
  // from a store that streams.
  let packed = async (sha: string) => {
    let slice = await options.slice?.(read, sha)
    if (!slice) return null
    let { object, offset, size, mime } = slice
    let part = sliceOf(await store.open?.(object), offset, size, sha)
    if (!part) throw new MissingBlob(sha, mime)
    return { part, mime }
  }

  let headOf = async (sha: string) => {
    let object = await store.open?.(sha) ?? (await packed(sha))?.part
    if (store.open && !object) return null
    if (!object) {
      let bytes = await store.get(sha)
      return bytes ? { bytes: bytes.subarray(0, HEAD), whole: true } : null
    }
    let to = Math.min(HEAD, object.size) - 1
    let bytes = to < 0 ? new Uint8Array() : new Uint8Array(
      await new Response(await object.read({ from: 0, to })).arrayBuffer(),
    )
    return { bytes, whole: object.size <= HEAD }
  }

  // The representation the rows at `sha` say now, fixed once and kept.
  let current = async (sha: string, eid?: string | null) => {
    let use = await useOf(sha)
    let said = naming.said(await read(line`.entity.eid=${[use, sha]}&*`), {
      sha,
      use,
    }) ?? await naming.current?.(read, sha)
    if (!said) return null
    let rep = representation(scope, sha, said.mime, said.name)
    // An address with a type its bytes fixed is checked against that type:
    // the row fixing it may not have landed yet (`keep`).
    if (!eid) {
      let [row] = await read(line`.entity.eid=${rep.eid} .representation`)
      if (
        row?.representation &&
        represents(rep.eid, row.representation as Representation)
      ) return rep
    }
    let head = await headOf(sha)
    if (!head) throw new MissingBlob(sha, said.mime)
    let fixed = await contentType(head.bytes, said.mime, head.whole)
    rep = representation(scope, sha, fixed, said.name)
    if (eid && rep.eid != eid) return null
    let writing = keepRep(rep, fixed != said.mime ? said.fix(fixed) : [])
    if (!options.keep) await writing
    else {
      // The rows say this representation now, so its address answers before
      // the row lands: a read of it that finds no row derives it again
      // (`recovered`). Waiting would hold a redirect on the write, which
      // starts a Store that has only answered reads (seconds).
      options.keep(writing.catch((e) => {
        if (!(e instanceof Stale) && !(e instanceof Pending)) {
          fault(e, `GET ${PREFIX}*`, options.tags)
        }
      }))
    }
    return rep
  }

  let keepRep = async (
    rep: ReturnType<typeof representation>,
    fixes: Bundle[],
  ) => {
    let applied = await host.graph.apply([
      { entity: { eid: rep.eid }, representation: rep.row },
      ...fixes,
    ], { trusted: true })
    if (!applied.some((b) => b.entity.eid == rep.eid && b.representation)) {
      throw new Error(`the representation ${rep.eid} was not written`)
    }
  }

  let recovered = async (sha: string, eid?: string | null) => {
    try {
      return await current(sha, eid)
    } catch (e) {
      if (!(e instanceof Stale)) throw e
      return await current(sha, eid)
    }
  }

  // The bytes of a served representation, as a fenced answer.
  let bytesOf = async (request: Request, sha: string, meta: Served) => {
    if (options.bytes) {
      let got = await servedVia(
        (seek) => options.bytes!(seek, sha),
        meta,
        request,
      )
      if (got.status == 404) {
        await got.body?.cancel()
        return null
      }
      if (![200, 206, 304, 416].includes(got.status)) {
        await got.body?.cancel()
        throw new Error(`the bytes at ${sha} answered ${got.status}`)
      }
      return got
    }
    let object = await store.open?.(sha)
    if (store.open && !object) return null
    let bytes = object ? null : await store.get(sha)
    if (!object && !bytes) return null
    return object
      ? servedOpen(object, meta, request)
      : served(bytes!, meta, request)
  }

  // A read the store could not answer: a refusal it relays as it came, its
  // wait among it, and anything else reported and unavailable.
  let unavailable = (e: unknown, request: Request) => {
    if (status(e) < 500) return refuse(e, request, options.tags)
    fault(e, where(request), options.tags)
    let answer = no(
      'Unavailable',
      'these bytes cannot be read just now',
      503,
      'blob_unavailable',
    )
    return options.unavailable?.(request, e, answer) ?? answer
  }

  // The reader's browser keeps the redirect for a week: every representation
  // of one sha is the same bytes, so a kept redirect at worst names a file by
  // an older name, and a removed file's representation is gone as its bare
  // address is.
  let REDIRECT = 'private, max-age=604800'

  let sliced = async (request: Request, sha: string) => {
    let slice = await packed(sha)
    return slice
      ? await servedOpen(
        slice.part,
        { mime: slice.mime, etag: `"${sha}"` },
        request,
      )
      : missing()
  }

  let get = async (request: Request, again = true): Promise<Response> => {
    let address = addressed(below(request).join('/'))
    if (!address) return missing()
    let { sha, eid } = address
    try {
      if (!eid) {
        let rep = await recovered(sha)
        if (!rep) return await sliced(request, sha)
        let to = new URL(request.url)
        to.pathname += `/${rep.eid}`
        return new Response(null, {
          status: 302,
          headers: { location: to.href, 'cache-control': REDIRECT },
        })
      }
      let rep = await (options.served
        ? options.served(sha, eid)
        : servable(read, { scope, naming }, sha, eid)) ??
        (await recovered(sha, eid))?.row
      if (!rep) {
        return missing()
      }
      let meta: Served = {
        mime: rep.media_type,
        name: rep.name,
        etag: `"${eid}"`,
        cache: 'browser',
        download: new URL(request.url).searchParams.has('download'),
      }
      let load = async (request: Request) => {
        let answer = await bytesOf(request, sha, meta)
        if (answer) {
          return answer
        }
        let slice = await packed(sha)
        if (!slice) {
          throw new MissingBlob(sha, meta.mime)
        }
        return await servedOpen(slice.part, meta, request)
      }
      return await options.variant?.(request, sha, meta, load) ??
        await load(request)
    } catch (e) {
      if (e instanceof MissingBlob && again && options.restore) {
        let back: boolean
        try {
          back = await options.restore(e.sha)
        } catch (failed) {
          return unavailable(failed, request)
        }
        if (back) return await get(request, false)
      }
      if (e instanceof MissingBlob) {
        let answer = missing()
        if (options.missing) return options.missing(request, e, answer)
        fault(e, where(request), options.tags)
        return answer
      }
      return unavailable(e, request)
    }
  }

  let put = writing((request) => {
    let [sha, n, ...rest] = below(request)
    if (!/^[0-9a-f]{64}$/.test(sha) || rest.length) {
      return Promise.resolve(
        no('Refused', 'an address is 64 lowercase hex digits', 400, 'refused'),
      )
    }
    return n == null ? whole(request, sha) : part(request, sha, n)
  })

  let post = writing((request) => {
    let [sha, ...rest] = below(request)
    return /^[0-9a-f]{64}$/.test(sha) && !rest.length
      ? begun(request, sha)
      : Promise.resolve(missing())
  })

  return [
    { method: 'GET', path: `${at}*`, handle: (r) => get(r) },
    { method: 'HEAD', path: `${at}*`, handle: (r) => get(r) },
    { method: 'POST', path: at.slice(0, -1), handle: writing(whole) },
    { method: 'POST', path: `${at}*`, handle: post },
    { method: 'PUT', path: `${at}*`, handle: put },
  ]
}
