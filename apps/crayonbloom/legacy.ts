// Existing printable, receipt and unsubscribe URLs keep their scoped reach.
// Rails' own signed sessions and ActiveStorage URLs did not carry over:
// its signing key was never installed here.
import { type Bundle, sha256 } from '@yaks/graph'
import { placed } from './pages/chrome.ts'
import { optOut, ready, slipped } from './pages/free.ts'

export type LegacyPrincipal = { owner?: string; via?: string }
export type LegacyStore = {
  query: (q: string) => Promise<Bundle[]>
  apply: (rows: Bundle[]) => Promise<unknown>
}
type LegacyRow = Bundle & {
  legacy_record?: { snapshot: Record<string, unknown> }
  legacy_asset?: {
    role: string
    blob: string
    mime: string
    source_blob?: string
  }
  book_print_receipt?: { receipt: Record<string, unknown> }
}
export type LegacyPorts = {
  asset?: (blob: string) => Promise<Response>
  printable?: (
    artwork: { blob: string; mime: string },
    title: string,
  ) => Promise<Response>
}

let records = async (db: LegacyStore, q: string): Promise<LegacyRow[]> =>
  await db.query(q) as LegacyRow[]
let artifact = async (ports: LegacyPorts, blob: string): Promise<Response> => {
  if (!ports.asset) {
    throw Error('The legacy asset read boundary is unavailable')
  }
  let response = await ports.asset(blob)
  if (!response.ok) {
    throw Error(`Imported asset read failed (${response.status})`)
  }
  let headers = new Headers(response.headers)
  headers.set('cache-control', 'no-store, private')
  return new Response(response.body, { status: response.status, headers })
}
let json = (value: unknown, status = 200): Response =>
  Response.json(value, {
    status,
    headers: { 'cache-control': 'no-store, private' },
  })
let missing = () => json({ error: 'This link is not available.' }, 404)
let wantsJson = (request: Request) =>
  !!request.headers.get('accept')?.includes('application/json')
/** Where the visitor's address puts the app path the worker was handed. */
let place = (request: Request) =>
  placed(
    request.headers.get('x-yak-address') ?? request.url,
    new URL(request.url).pathname,
  )
let decoded = (value: string): string | null => {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}
let valid = (value?: string): boolean =>
  !!value && /^[a-f0-9-]{36}$/i.test(value)
let principal = (who: LegacyPrincipal): string[] => [
  ...(valid(who.owner) ? [`.legacy_record.owner=${who.owner}`] : []),
  ...(valid(who.via)
    ? [`.legacy_record.via=${who.via}&!legacy_record.owner`]
    : []),
]

/** This reads only source history; it cannot submit, charge or regenerate. */
export let legacyPage = async (
  request: Request,
  db: LegacyStore,
  who: LegacyPrincipal,
  now = new Date().toISOString(),
  ports: LegacyPorts = {},
): Promise<Response | null> => {
  let path = new URL(request.url).pathname
  let page = path.match(/^\/free_pages\/([^/]+)(?:\/(artwork|download))?$/)
  if (page && request.method === 'GET') {
    let token = decoded(page[1])
    if (!token) return missing()
    let [row] = await records(
      db,
      `.legacy_page.digest=${sha256(token)}&?legacy_record`,
    )
    if (!row) return missing()
    let snapshot = row.legacy_record?.snapshot ?? {}
    let artwork = (await records(db, `.legacy_asset.record=${row.entity.eid}`))
      .find((r) => r.legacy_asset?.role === 'artwork')?.legacy_asset
    // Rails' gate: the art shows once drawn and claimed with an email.
    let art = snapshot.status === 'completed' && snapshot.email
      ? artwork
      : undefined
    if (page[2] === 'artwork') {
      return art ? artifact(ports, art.blob) : missing()
    }
    if (page[2] === 'download') {
      if (!art || !ports.printable) return missing()
      return ports.printable(art, String(snapshot.prompt ?? ''))
    }
    if (wantsJson(request)) {
      return json({
        prompt: snapshot.prompt,
        status: snapshot.status,
        artwork: art ? [art] : [],
      })
    }
    return art
      ? ready(
        place(request),
        '/free_pages/' + encodeURIComponent(token),
        String(snapshot.prompt ?? ''),
        art.mime === 'image/png',
      )
      : slipped(place(request))
  }
  let order = path.match(/^\/orders\/(\d+)$/)
  if (order && request.method === 'GET') {
    let access = principal(who)
    if (!access.length) return missing()
    let rows = (await Promise.all(access.map((filter) =>
      records(db, `.legacy_record.table=orders&${filter}&?book_print_receipt`)
    ))).flat()
    let row = rows.find((r) =>
      String(r.legacy_record?.snapshot.id) === order[1]
    )
    let receipt = row?.book_print_receipt?.receipt
    if (!receipt?.historical) {
      return missing()
    }
    return json({
      id: receipt.id,
      title: receipt.title,
      status: receipt.status,
      tracking: receipt.tracking ?? null,
    })
  }
  let unsubscribe = path.match(/^\/unsubscribe\/([^/]+)$/)
  if (unsubscribe && ['GET', 'POST'].includes(request.method)) {
    let token = decoded(unsubscribe[1])
    if (!token) return missing()
    let [row] = await db.query(
      `.legacy_opt_out.digest=${sha256(token)}&?mail_opt_out`,
    )
    if (!row) return missing()
    if (request.method === 'POST' && !row.mail_opt_out) {
      await db.apply([{ entity: row.entity, mail_opt_out: { at: now } }])
    }
    let unsubscribed = request.method === 'POST' || !!row.mail_opt_out
    return wantsJson(request)
      ? json({ unsubscribed })
      : optOut(place(request), unsubscribed)
  }
  return null
}
