// The bytes of a file in a person's conversation with their Operator, read by
// its attachment id for whoever it is theirs.
import type { Bucket } from '@yaks/blob'
import type { Space } from '@yaks/platform/directory-types'
import {
  attached,
  attachmentNamed,
  opened,
} from '@yaks/serving/space-attachments'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { holdsAttachment } from './operator-attachments.ts'

/** Who asks for an attachment. */
export type Reader = { person?: string | null; contentApp?: string }

/** What a host lends the reads: its bucket, and the space's Operator store
 * asked as the reader. */
export type AttachmentHost<E, W extends Reader> = {
  bucket: (env: E) => Bucket
  query: (env: E, space: Space, who: W, q: string) => Promise<unknown>
}

/** An attachment where a caller requires it, refused when absent. */
export type AttachmentReads<E, W> = {
  attachmentBytes: (
    env: E,
    space: Space,
    id: string,
    who: W,
  ) => Promise<Uint8Array<ArrayBuffer>>
  /** the same attachment, with its length and a streaming body */
  attachmentStream: (
    env: E,
    space: Space,
    id: string,
    who: W,
  ) => Promise<NonNullable<Awaited<ReturnType<typeof opened>>>>
}

let present = <T>(space: Space, id: string, value: T | null): T => {
  if (value == null) {
    throw refuse(
      'missing',
      refusalWords(
        `${space.slug} keeps no attachment ${id}. Use the attachment id from the conversation or list your attachments in this space and use their attachment.artifact values. For a file uploaded to an app, pass app as well.\n`,
        commandRef('graph_query', {
          space: space.slug,
          self: true,
          q: '.attachment&*',
        }),
      ),
    )
  }
  return value
}

/** Attachment reads over a host. */
export let attachmentReads = <E, W extends Reader>(
  host: AttachmentHost<E, W>,
): AttachmentReads<E, W> => {
  let required = async (env: E, space: Space, id: string, who: W) => {
    attachmentNamed(id)
    // A content panel's person has files in its conversation alone, opened
    // there, never by their bytes.
    let allowed = !!who.person && !who.contentApp && await holdsAttachment(
      (q) => host.query(env, space, who, q),
      who.person,
      id,
    )
    if (!allowed) present(space, id, null)
  }
  return {
    attachmentBytes: async (env, space, id, who) => {
      await required(env, space, id, who)
      return present(space, id, await attached(host.bucket(env), space, id))
    },
    attachmentStream: async (env, space, id, who) => {
      await required(env, space, id, who)
      return present(space, id, await opened(host.bucket(env), space, id))
    },
  }
}
