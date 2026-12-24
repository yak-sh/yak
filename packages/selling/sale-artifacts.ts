// Private artifact uploads, entitlement checks, and reference file routes.
import { type Artifact, bodyOf, type Put } from '@yaks/blob'
import { type Kept, useOf } from '@yaks/blob/upload'
import type { Bundle, Comp } from '@yaks/graph'
import { type Line, line, sub } from '@yaks/query'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Meta } from '@yaks/platform/meta'
import type { imageVariant } from '@yaks/platform/blob-images'
import { referenceFiles } from './reference-files.ts'
import {
  accessFilter,
  allowed,
  customer,
  editor,
  missing,
  privateJson,
  type SaleAsked,
} from './sale-request.ts'
import {
  ARTIFACT_LIFE,
  artifactPermit,
  artifactTicket,
  type Buyer,
  protectedArtifact,
  type SaleAccess,
} from './sale-private.ts'

export type UploadArtifact = (
  space: Space,
  app: App,
  bytes: Put,
  file: {
    mime: string
    name: string
    protect: (rows: Bundle[], sha: string, size: number) => Bundle[]
  },
) => Promise<Kept>

type KeptArtifact = {
  eid: string
  attachment: string
  url: string
  mime: string
  bytes: number
} & Partial<NonNullable<Kept['size']>>

export type ArtifactHost = {
  SESSION_SECRET?: string
  store: (space: Space, app: App) => Pick<Meta, 'query' | 'apply'>
  upload: UploadArtifact
  bytes: (
    space: Space,
    app: App,
    sha: string,
    range?: string | null,
    method?: string,
  ) => Promise<Response>
  resize: (
    space: Space,
    app: App,
    base: string,
  ) => ReturnType<typeof imageVariant>
  references: (
    space: Space,
    app: App,
  ) => Omit<Parameters<typeof referenceFiles>[0], 'find' | 'keep'>
}

type Asked = SaleAsked<ArtifactHost>

let artifactRows = (rows: Bundle[], sha: string, bytes: number) => {
  let attachment = rows.find((row) => row.attachment)!.attachment as Comp
  return rows.map((row) =>
    row.entity.eid == sha
      ? {
        ...row,
        artifact: { address: sha, media_type: attachment.mime, size: bytes },
      }
      : row
  )
}

/** Keep `bytes` as a private artifact of one customer of `app`: the seller's
 * app reads it on their behalf (`subject=customer`), and nobody else can.
 * A file a customer sends a seller arrives here, by the seller's worker
 * (`/pay/artifacts`) or by the app's MCP door (app-mcp.ts). */
export let keepArtifact = async (
  upload: UploadArtifact,
  space: Space,
  app: App,
  bytes: Put,
  file: { mime: string; name: string },
  customer: SaleAccess,
): Promise<KeptArtifact> => {
  let kept = await upload(
    space,
    app,
    bytes,
    {
      ...file,
      protect: (rows, sha, size) =>
        protectedArtifact(artifactRows(rows, sha, size), sha, customer),
    },
  )
  return {
    eid: kept.sha,
    attachment: kept.use,
    url: `/${app.slug}/api/pay/artifacts/${kept.sha}`,
    mime: kept.mime,
    bytes: kept.bytes,
    ...kept.size,
  }
}

export let upload = async (at: Asked): Promise<Response> => {
  if (at.req.method != 'POST') return at.json(405, 'method_not_allowed')
  if (!editor(at)) return at.json(403, 'not_an_editor')
  let url = new URL(at.req.url)
  let buyer = url.searchParams.get('buyer')
  let via = url.searchParams.get('via')
  if (!buyer && !via) return at.json(400, 'missing_customer')
  let bytes = bodyOf(at.req)
  if (bytes.size === 0) return at.json(400, 'no_bytes')
  let name = at.req.headers.get('x-yak-name') ?? ''
  try {
    name = decodeURIComponent(name)
  } catch { /* Keep the sent name. */ }
  return privateJson(
    await keepArtifact(at.env.upload, at.space, at.app, bytes, {
      mime: at.req.headers.get('content-type') ?? 'application/octet-stream',
      name,
    }, { buyer, via }),
  )
}

let entitled = async (at: Asked, sha: string, subject?: Buyer) => {
  let rows = await at.env.store(at.space, at.app).query(
    line`.sale_artifact.artifact=${sha} ?sale_access`,
  )
  return rows.some((row) => allowed(at, row, subject))
}

/** Scheduled app work narrows its merchant authority to the captured customer.
 * A missing customer in this mode never falls back to the seller. */
let artifactSubject = (at: Asked): Buyer | Response | undefined => {
  let params = new URL(at.req.url).searchParams
  let mode = params.get('subject')
  if (!params.has('subject') && !params.has('buyer') && !params.has('via')) {
    return undefined
  }
  if (mode != 'customer') {
    return at.json(
      400,
      'subject',
      'Use subject=customer to restrict an artifact read',
    )
  }
  if (!editor(at)) {
    return at.json(
      403,
      'subject',
      'Only the seller app or an editor selects a customer subject',
    )
  }
  let person = params.get('buyer'), via = params.get('via')
  if (!person && !via) {
    return at.json(
      400,
      'missing_customer',
      'A customer subject needs its buyer or browser instrument',
    )
  }
  return { person, via }
}

// One returned value per selected address, even if many customers or browser
// instruments hold it. Chunked reads keep query URLs and returned rows bounded.
let linkedArtifacts = async (
  read: (asked: Line) => Promise<unknown>,
  artifacts: string[],
  who?: Buyer,
): Promise<Set<string>> => {
  let filter = who ? accessFilter(who) : line``
  if (filter === null) return new Set()
  let found = new Set<string>()
  for (let at = 0; at < artifacts.length; at += 128) {
    let chunk = artifacts.slice(at, at + 128)
    let rows = await read(
      line`.sale_artifact.artifact=${chunk} ${
        sub(filter)
      } .distinct=sale_artifact.artifact`,
    ) as { distinct: string[] }
    for (let sha of rows.distinct) found.add(sha)
  }
  return found
}

let artifactUrl = async (at: Asked, sha: string, now: number) => {
  let url = new URL(at.req.url)
  url.pathname = url.pathname.slice(0, url.pathname.lastIndexOf('/artifacts')) +
    `/artifacts/${sha}`
  url.search = ''
  url.searchParams.set(
    'ticket',
    await artifactTicket(at.app.eid, sha, at.env.SESSION_SECRET!, now),
  )
  return { artifact: sha, url: url.href, expires: now + ARTIFACT_LIFE }
}

export let artifactLinks = async (at: Asked): Promise<Response> => {
  if (at.req.method != 'POST') return at.json(405, 'method_not_allowed')
  let subject = artifactSubject(at)
  if (subject instanceof Response) return subject
  let body = await at.req.json().catch(() => null) as
    | { artifacts?: unknown }
    | null
  let input = body?.artifacts
  if (
    !Array.isArray(input) || !input.length || input.length > 800 ||
    !input.every((sha) => typeof sha == 'string' && /^[0-9a-f]{64}$/.test(sha))
  ) {
    return at.json(
      400,
      'artifacts',
      'artifacts must contain 1 to 800 content-addressed artifact ids',
    )
  }
  let artifacts = [...new Set(input)] as string[]
  let graph = at.env.store(at.space, at.app)
  let found = await linkedArtifacts(
    (asked) => graph.query(asked),
    artifacts,
    !subject && editor(at) ? undefined : customer(at, subject),
  )
  if (artifacts.some((sha) => !found.has(sha))) return missing()
  if (!at.env.SESSION_SECRET) return at.json(503, 'signing_unavailable')
  let now = Date.now()
  // Warm the signing key once before parallel signing, including in a cold
  // isolate; the shared key cache deliberately does not keep pending imports.
  let first = await artifactUrl(at, artifacts[0], now)
  let rest = await Promise.all(
    artifacts.slice(1).map((sha) => artifactUrl(at, sha, now)),
  )
  return privateJson({ links: [first, ...rest], expires: now + ARTIFACT_LIFE })
}

export let artifacts = async (
  at: Asked,
  sha: string,
  link: boolean,
): Promise<Response> => {
  let { req, env, app, space } = at
  let subject = artifactSubject(at)
  if (subject instanceof Response) return subject
  let token = new URL(req.url).searchParams.get('ticket')
  let signed = !subject && !link && !!token && !!env.SESSION_SECRET &&
    await artifactPermit(token, app.eid, sha, env.SESSION_SECRET)
  if (!signed && !await entitled(at, sha, subject)) return missing()
  if (link) {
    if (req.method != 'POST') return at.json(405, 'method_not_allowed')
    if (!env.SESSION_SECRET) return at.json(503, 'signing_unavailable')
    let now = Date.now()
    let { url, expires } = await artifactUrl(at, sha, now)
    return privateJson({ url, expires })
  }
  if (req.method != 'GET' && req.method != 'HEAD') {
    return at.json(405, 'method_not_allowed')
  }
  // A signed URL never revives bytes whose entitlement has been removed.
  if (
    signed &&
    !(await env.store(space, app).query(line`.sale_artifact.artifact=${sha}`))
      .length
  ) {
    return missing()
  }
  let [file] = await env.store(space, app).query(
    line`.entity.eid=${await useOf(sha)}`,
  )
  if (!file?.attachment) return missing()
  let mime = String((file.attachment as Comp).mime)
  let read = (range?: string | null, method?: string) =>
    env.bytes(space, app, sha, range, method)
  // Select a variant only after the reader is entitled to the original.
  let sized = await env.resize(
    space,
    app,
    new URL(req.url).pathname.slice(0, -at.path.length) + '/blob/',
  )(req, sha, { mime, etag: sha }, async () => {
    let source = await read()
    if (source.ok) return source
    await source.body?.cancel()
    return null
  })
  if (sized) return sized
  let body = await read(req.headers.get('range'), req.method)
  if (!body.ok) return body
  let headers = new Headers(body.headers)
  headers.set('content-type', mime)
  headers.set('cache-control', 'private, no-store')
  headers.set('x-content-type-options', 'nosniff')
  return new Response(body.body, { status: body.status, headers })
}

/** Reference files stay in their separate, seller-only store. */
export let references = (at: Asked): Response | Promise<Response> => {
  if (!editor(at)) return at.json(403, 'not_an_editor')
  let db = at.env.store(at.space, at.app)
  return referenceFiles({
    ...at.env.references(at.space, at.app),
    find: async (id) => {
      let [row] = await db.query(line`.entity.eid=${id} .artifact`)
      return row?.artifact as Artifact | undefined
    },
    keep: async (eid, artifact) => {
      await db.apply([{ entity: { eid }, artifact, sale_access: {} }])
    },
  })(at.req, at.path)
}
