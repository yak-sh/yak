// The private directory supplement to an Operator's correspondence history.
import type { Bundle, Comp } from '@yaks/graph'
import type { Source } from '@yaks/mail/sent'
import type { Built } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { addressesIn } from './addresses.ts'

type SentSources = { handles: string[]; sources: Source[] }

// Confirmation, restore, review and unsubscribe links can carry credentials.
// The history needs what the message said, not a link that can act as its reader.
let withoutLinks = (s: unknown) =>
  typeof s == 'string'
    ? s.replace(/https?:\/\/[^\s<>]+/gi, '[link omitted]')
    : s

let message = (row: Bundle): Bundle => {
  if (!row.mail && !row.text) return row
  let doc = row.doc as Comp | undefined
  let mail = row.mail as Comp | undefined
  return {
    entity: row.entity,
    mail: mail && { from: mail.from, at: mail.at, sign_in: mail.sign_in },
    text: row.text,
    created: row.created,
    delivered: row.delivered,
    ...doc
      ? {
        doc: { title: doc.title, body: withoutLinks(doc.body) },
      }
      : {},
  }
}

/** Lend directory history only for a verified person's own addresses. `person`
 * comes from the trusted channel, never a tool argument. A draft to somebody
 * else must not expose their platform notices or the caller's. */
export let platformSent = async (
  read: (q: Built) => Promise<Bundle[]>,
  vocab: Vocab,
  person: string,
  handles: string[],
): Promise<SentSources | undefined> => {
  let addresses = (await addressesIn(read, person))
    .map((a) => a.address)
  if (!handles.some((h) => addresses.includes(h))) return
  return {
    handles: [person, ...addresses],
    sources: [{ vocab, read: async (q) => (await read(q)).map(message) }],
  }
}
