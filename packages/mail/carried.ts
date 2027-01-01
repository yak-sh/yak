// What mail makes of a letter another graph carried here (@yaks/reach
// `./carried`): an arrival like any other (./arrive.ts). Whom it is for, which
// letter it answers, who wrote it and whether it is here already are this
// graph's to work out, so the letter is read again from what it says of its
// own envelope. The graph that carried it says `verified` only of a letter
// whose From address was vouched for, and @yaks/reach takes rows from that
// graph alone.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { DOC } from '@yaks/doc'
import { arrived } from './arrive.ts'
import { DELIVER, MAIL } from './comp.ts'
import type { Options } from './options.ts'
import { readings } from './readings.ts'

let str = (v: unknown): string => typeof v == 'string' ? v : ''

/** Reads a carried row: a letter that arrived is recorded as an arrival under
 * the eid it has, and nothing where its Message-ID is here. Anything else is
 * not mail's to say. */
export let taking = (
  host: { graph: Graph } & Partial<Pick<Host, 'config' | 'load'>>,
  options: Options = {},
): (row: Bundle) => Promise<Bundle[] | undefined> => {
  let read: ReturnType<typeof readings> | undefined
  return async (row) => {
    let mail = row[MAIL] as Comp | undefined
    if (!mail?.message_id || !mail.to || row[DELIVER]) return
    let doc = (row[DOC] ?? {}) as Comp
    let heads: Record<string, string> = {
      from: str(mail.from),
      subject: str(doc.title),
      'message-id': `<${str(mail.message_id)}>`,
      'in-reply-to': str(mail.in_reply_to),
      'reply-to': str(mail.reply_address),
      'auto-submitted': mail.automatic ? 'auto-generated' : '',
    }
    let receive = arrived({
      graph: host.graph,
      domain: options.domain,
      triage: options.triage,
      publicAddresses: options.publicAddresses,
      readings: await (read ??= readings(host)),
    })
    return await receive({
      from: str(mail.from),
      to: str(mail.to),
      headers: { get: (name) => heads[name.toLowerCase()] || null },
    }, {
      eid: row.entity.eid,
      text: str(doc.body),
      ...mail.at ? { at: str(mail.at) } : {},
      verified: mail.verified === true,
      vouched: mail.verified === true,
    })
  }
}
