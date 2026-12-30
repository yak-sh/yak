// An app's upload read back by a tool, for a caller with no browser session:
// the rows the caller may read decide which bytes they reach.
import type { Bundle } from '@yaks/graph'
import type { Line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import type { Objects } from './object.ts'
import { artifactBytes } from './artifact.ts'
import { uploads } from './uploads.ts'

/** An app a call named, as far as reading a file out of it goes. */
export type UploadsAt = {
  space: { slug: string }
  app: { slug: string }
  /** the app's store, read as the caller */
  graph: { query: (line: Line) => Promise<Bundle[]> }
  /** where its uploads' bytes are */
  kept: () => { objects: Pick<Objects, 'open' | 'read'>; prefix: string }
}

/** The largest upload a tool reads whole, in bytes. */
export let READ_LIMIT: number = 32 * 1024 * 1024

/** The bytes of an app's upload by either id `app_upload` answers: `blob`, the
 * bytes' own address, or `attachment`, the row naming them. Refused as missing
 * where no attachment row the caller may read names it. */
export let uploadBytes = async (
  { space, app, graph, kept }: UploadsAt,
  id: string,
): Promise<Uint8Array> => {
  if (!/^[0-9a-f]{64}$/.test(id)) {
    throw refuse('arguments', `attachment: ${id} is not an attachment id`)
  }
  let { chosen, named } = uploads.listing!
  let rows = await graph.query(chosen([id]) as Line)
  let sha = rows.map((row) => named(row)?.sha).find(Boolean)
  let { objects, prefix } = kept()
  let held = sha ? await objects.open(prefix + sha) : null
  if (!sha || !held) {
    throw refuse(
      'missing',
      `${space.slug}/${app.slug} keeps no upload ${id} that you can read. ` +
        'Use the blob or attachment id its upload answered.',
    )
  }
  if (held.size > READ_LIMIT) {
    throw refuse(
      'limit',
      `This upload is ${held.size} bytes, and a tool reads at most ${READ_LIMIT}.`,
    )
  }
  let bytes = await artifactBytes({
    has: () => true,
    get: async () => await objects.read(prefix + sha) ?? undefined,
    put: () => {},
  }, { address: sha })
  if (!bytes) throw refuse('missing', 'The upload was erased as it was read.')
  return bytes
}
