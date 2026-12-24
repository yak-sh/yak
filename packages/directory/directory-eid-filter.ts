// The directory's wire and legacy migration for current app entity-ID filters.
import type { Bucket } from '@yaks/blob'
import { fromBase64, toBase64 } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { sha256, token } from '@yaks/graph/sha256'

/** Where a filter's bytes are kept in the bucket, by their digest. */
export let filterKey = (digest: string) => `eids/${digest}`

/** Small filters travel with their digest in the directory's answer. */
export type { Published } from '@yaks/platform/eid-filter-types'
import type { Published } from '@yaks/platform/eid-filter-types'
// An inline value of "" says the bucket copy was checked and did not fit.
// It is never used as a filter. Keep both the row and reply sizes bounded.
export let INLINE = 64 << 10
let INLINE_REPLY = 1 << 20
export let FILL = 16
let READERS = 4
let INLINE_TEXT = Math.ceil(INLINE / 3) * 4
// Old directory code accepts the digest but does not store the inline bytes.
export let EIDS_INLINE = 'x-yak-eids-inline'

export let published = (eids: unknown): Published | undefined => {
  let value = eids as { filter?: unknown; inline?: unknown } | null
  return typeof value?.filter == 'string' && /^[0-9a-f]{64}$/.test(value.filter)
    ? {
      filter: value.filter,
      ...typeof value.inline == 'string' ? { inline: value.inline } : {},
    }
    : undefined
}

// Only a whole filter at the directory's digest can rule a store out.
export let matches = (filter: string, bytes: Uint8Array): boolean =>
  bytes.length > 1 && bytes[0] !== 0 && bytes[0] !== 0x80 &&
  sha256(bytes) == filter

// Malformed optional bytes cannot rule a store out. Keep the digest for the
// ordinary fallback, including during a rolling deploy.
export let inlineBytes = (
  filter: string,
  inline: unknown,
): Uint8Array | undefined => {
  if (typeof inline != 'string' || inline.length > INLINE_TEXT) {
    return
  }
  try {
    let bytes = fromBase64(inline)
    if (bytes.length <= INLINE && matches(filter, bytes)) {
      return bytes
    }
  } catch {
    // Not a usable inline filter.
  }
}

/** The value stored by a publication; an invalid value leaves the digest usable. */
export let checkedInline = (filter: string, inline: unknown): string | null => {
  if (inline === '') return ''
  let bytes = inlineBytes(filter, inline)
  return bytes ? toBase64(bytes) : null
}

/** Return only as many inline bytes as fit in one directory answer. */
export let filterReply = (
  rows: Bundle[],
  inline: boolean,
): Record<string, string | Published> => {
  let left = INLINE_REPLY,
    reply: Record<string, string | Published> = Object.create(null)
  for (let { entity: { eid }, eids } of rows) {
    let value = published(eids)
    if (!value) continue
    let bytes = value.inline
    if (!inline) reply[eid] = value.filter
    else if (bytes && bytes.length <= INLINE_TEXT && bytes.length <= left) {
      left -= bytes.length
      reply[eid] = value
    } else reply[eid] = { filter: value.filter }
  }
  return reply
}

/** Materialize the immutable bytes for directory rows written before inline
 * publication. Store the result only if the same filter is still current and
 * no writer has filled or withdrawn it. No app objects are woken. */
export let filterBackfill = async (
  rows: Bundle[],
  bucket: Pick<Bucket, 'get'>,
  write: (patch: Bundle) => Promise<unknown>,
  offset = 0,
): Promise<void> => {
  let pending: { eid: string; filter: string }[] = []
  // Rotate past missing or unreadable objects so they do not hold up other rows.
  for (let i = 0; i < rows.length && pending.length < FILL; i++) {
    let { entity: { eid }, eids } = rows[(offset + i) % rows.length]
    let value = published(eids)
    if (value && value.inline == null) {
      pending.push({ eid, filter: value.filter })
    }
  }
  let reads = new Map<string, Promise<string | undefined>>()
  let load = async (filter: string) => {
    let object = await bucket.get(filterKey(filter))
    if (!object) return
    if (object.size > INLINE) {
      await object.body.cancel()
      return ''
    }
    let bytes = new Uint8Array(await object.arrayBuffer())
    return matches(filter, bytes) ? toBase64(bytes) : undefined
  }
  // Limit concurrent open bucket bodies. Reuse a read for identical digests.
  let failures: unknown[] = []
  for (let i = 0; i < pending.length; i += READERS) {
    let done = await Promise.allSettled(
      pending.slice(i, i + READERS).map(async ({ eid, filter }) => {
        let loaded = reads.get(filter)
        if (!loaded) reads.set(filter, loaded = load(filter))
        let inline = await loaded
        if (inline == null) return
        await write({
          entity: { eid },
          eids: { inline },
          $was: { eids: { filter: token(filter), inline: null } },
        })
      }),
    )
    for (let result of done) {
      if (result.status == 'rejected') failures.push(result.reason)
    }
  }
  if (failures.length) throw failures[0]
}
