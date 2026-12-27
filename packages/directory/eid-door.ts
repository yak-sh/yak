// The directory's `/eids` door: which eids each app's store may hold, as the
// store says it (./eid-filter.ts). What is kept is the key of a filter's bytes,
// with the bytes themselves for a small one, or null once the store holds an
// eid its filter lacks. A store waits for this before it answers the write
// that moved it, so a read across the reach never trusts a filter missing an
// eid that write made. Such a read asks as it begins, so what it trusts is what
// the stores say now, however long ago the reach was read.
import { json } from '@yaks/api'
import type { Bucket } from '@yaks/blob'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { type Built, line } from '@yaks/query'
import {
  checkedInline,
  EIDS_INLINE,
  FILL,
  filterBackfill,
  filterReply,
  published,
} from './directory-eid-filter.ts'

/** What the directory's host lends the door. */
export type EidDoorHost = {
  read: (query: Built) => Bundle[] | Promise<Bundle[]>
  /** writes rows as they are, unstamped */
  write: (rows: Bundle[]) => unknown
  /** where the filters' bytes are kept */
  bucket: () => Pick<Bucket, 'get'> | undefined
  /** runs work no request waits for */
  behind: (work: () => Promise<void>) => void
  failed: (error: unknown) => void
}

let named = (eid: unknown): eid is string =>
  typeof eid == 'string' && /^[a-zA-Z0-9_-]+$/.test(eid)

let digest = (filter: unknown): filter is string =>
  typeof filter == 'string' && /^[0-9a-f]{64}$/.test(filter)

/** The door over the directory `host` holds. The host lets in only the kernel. */
export let eidDoor = (
  host: EidDoorHost,
): (request: Request) => Promise<Response> => {
  let filling = false
  let offset = 0

  // Old stores may never be touched (their filters keep them asleep). Fill the
  // directory behind the lookup, without waiting for a store to republish. A
  // concurrent write can supersede any of these rows.
  let fill = (rows: Bundle[], bucket: Pick<Bucket, 'get'>) => {
    let from = offset
    offset += FILL
    filling = true
    host.behind(() =>
      filterBackfill(rows, bucket, async (patch) => {
        try {
          await host.write([patch])
        } catch (error) {
          if (!(error instanceof Stale)) throw error
        }
      }, from).catch(host.failed).finally(() => {
        filling = false
      })
    )
  }

  // The filters of the apps named.
  let told = async (request: Request) => {
    let params = new URL(request.url).searchParams
    let apps = (params.get('apps') ?? '').split(',').filter(named)
    let rows = apps.length
      ? await host.read(line`.entity.eid=${apps} ?eids`)
      : []
    let inline = params.has('inline'), bucket = host.bucket()
    let bare = (row: Bundle) => {
      let value = published(row.eids)
      return !!value && value.inline == null
    }
    if (inline && bucket && !filling && rows.some(bare)) fill(rows, bucket)
    return Response.json(filterReply(rows, inline))
  }

  // One store's filter, as it says it.
  let taken = async (request: Request) => {
    let { eid, store, filter, inline } = await request.json() as Record<
      string,
      unknown
    >
    if (
      !named(eid) || typeof store != 'string' ||
      (filter !== null && !digest(filter))
    ) {
      return json({
        error: 'Refused',
        message: 'an app id, its store and a filter key, or null, are required',
      }, 400)
    }
    // Only the store the app's row names says what the app holds: a preview's
    // or a copy's store holds other rows.
    let [app] = await host.read(line`.entity.eid=${eid} ?app`)
    if ((app?.app as { store?: string } | undefined)?.store != store) {
      return json({ error: 'NotFound', message: 'no such app store' }, 404)
    }
    let eids = filter ? { filter, inline: checkedInline(filter, inline) } : null
    await host.write([{ entity: { eid }, eids }])
    return new Response(null, { status: 204, headers: { [EIDS_INLINE]: '1' } })
  }

  return async (request) =>
    request.method == 'GET'
      ? await told(request)
      : request.method == 'POST'
      ? await taken(request)
      : json({ error: 'NotFound', message: 'no route' }, 404)
}
