// A file or message text from a conversation with the Operator is kept in
// the bucket under its space, named by the digest of its bytes
// (operator-channels.ts `keepFile`). That digest is its attachment id: what
// the conversation calls it, and what library_add and sandbox_write read it by.
import { artifactBytes, type Blobs, prefixed } from '@yaks/blob'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { r2Objects } from './lib/objects.ts'
import { refuse } from '@yaks/tools/arguments'
import { holdsAttachment } from '@yaks/platform/operator-attachments'
import { storeQuery } from './build-door.ts'
import type { Who } from './session.ts'

import { attachmentPrefix } from '@yaks/platform/attachment-key'

/** The space's Operator attachments, a @yaks/blob store under their prefix,
 * counted as every trip to the bucket is (lib/objects.ts). */
export let attachments = (
  env: Pick<Env, 'BLOBS'>,
  space: Pick<Space, 'store'>,
): Blobs => prefixed(r2Objects(env.BLOBS), attachmentPrefix(space))

/** The bytes of the space's attachment by its id, or null when the space
 * keeps none by it; an id that cannot be one is refused, and bytes that are
 * not the ones it names throw (@yaks/blob `artifactBytes`). */
export let attached = async (
  env: Pick<Env, 'BLOBS'>,
  space: Pick<Space, 'store'>,
  id: string,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  if (!/^[0-9a-f]{64}$/.test(id)) {
    throw refuse('arguments', `attachment: ${id} is not an attachment id`)
  }
  let kept = await artifactBytes(attachments(env, space), { address: id })
  return (kept ?? null) as Uint8Array<ArrayBuffer> | null
}

/** An attachment where a caller requires its bytes, refused when absent. */
export let attachmentBytes = async (
  env: Env,
  space: Space,
  id: string,
  who: Who,
) => {
  await requireAttachment(env, space, id, who)
  return present(space, id, await attached(env, space, id))
}

/** The same attachment, with its length and a streaming body. */
export let attachmentStream = async (
  env: Env,
  space: Space,
  id: string,
  who: Who,
) => {
  await requireAttachment(env, space, id, who)
  return present(space, id, await openedAttachment(env, space, id))
}

// The bytes opened, once `requireAttachment` has said they are the caller's.
let openedAttachment = async (env: Env, space: Space, id: string) => {
  if (!/^[0-9a-f]{64}$/.test(id)) {
    throw refuse('arguments', `attachment: ${id} is not an attachment id`)
  }
  let source = await attachments(env, space).open!(id)
  return source && { sha: id, size: source.size, stream: await source.read() }
}

let present = <T>(space: Space, id: string, value: T | null): T => {
  if (value == null) {
    throw refuse(
      'missing',
      `${space.slug} keeps no attachment ${id}. Use the attachment id from ` +
        'the conversation or list your attachments in this space and use ' +
        `their attachment.artifact values.\ngraph_query ${
          JSON.stringify({ space: space.slug, self: true, q: '.attachment&*' })
        }`,
    )
  }
  return value
}

let requireAttachment = async (
  env: Env,
  space: Space,
  id: string,
  who: Who,
) => {
  if (!/^[0-9a-f]{64}$/.test(id)) {
    throw refuse('arguments', `attachment: ${id} is not an attachment id`)
  }
  // A content panel's person has files in its conversation alone, opened there
  // (operator-page.ts), never by their bytes.
  let allowed = !!who.person && !who.contentApp && await holdsAttachment(
    (q) => storeQuery(env, space, who, q),
    who.person,
    id,
  )
  if (!allowed) present(space, id, null)
}

/** Original UTF-8 text, without replacing invalid bytes or dropping a BOM. */
export let attachmentText = (bytes: Uint8Array) => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    )
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    throw refuse('arguments', 'This attachment is not valid UTF-8 text.')
  }
}
