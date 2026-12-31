// The alerts a person was told that no letter or text records: one waiting to
// go, one a browser or a chat platform took, one kept in Updates alone. Beside
// their letters and texts, these are the rest of what they were sent
// (@yaks/mail/sent), so whoever writes to them next reads them too.

import type { Bundle, Comp } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import { shortened } from './alerts.ts'

type Read = (q: Built) => Bundle[] | Promise<Bundle[]>

let part = (row: Bundle, name: string) => row[name] as Comp | undefined

// An alert as a message: its subject and words, and what they answered.
let message = (row: Bundle): Bundle => {
  let decision = part(row, 'decision'), doc = part(row, 'doc')
  let choice = part(row, 'decided')?.choice
  return {
    entity: row.entity,
    created: row.created,
    delivered: row.delivered,
    doc: decision
      ? {
        body: `${decision.question ?? ''}${
          choice ? `\n\nAnswered: ${choice}` : ''
        }`,
      }
      : { title: doc?.title, body: doc?.body },
  }
}

// How a text carrying this alert begins (./alerts.ts `tell`).
let opening = (row: Bundle) => {
  let decision = part(row, 'decision'), doc = part(row, 'doc')
  return shortened(
    decision
      ? String(decision.question ?? '').trim()
      : [doc?.title, doc?.body].map((s) => String(s ?? '').trim())
        .filter(Boolean).join('\n\n'),
  )
}

/** The notifications to a person and the decisions asked of them, as messages
 * for @yaks/mail/sent `sentTo`: those of the last `days`, and the `last` of
 * each. `handles` name the person: eids, addresses and numbers. An alert whose
 * text or letter was kept is left to that row; one texted with no row kept is
 * told here. */
export let alertsTo = async (
  read: Read,
  handles: string[],
  { now = Date.now(), days = 7, last = 10 }: {
    now?: number
    days?: number
    last?: number
  } = {},
): Promise<Bundle[]> => {
  let people = handles.filter((h) =>
    h && !h.includes('@') && !h.startsWith('+')
  )
  let numbers = handles.filter((h) => h.startsWith('+'))
  if (!people.length) return []
  let week = new Date(now - days * 864e5).toISOString()
  let found = (await Promise.all([
    read(line`.notification.to=${people}&.created.at>${week}&*`),
    read(
      line`.notification.to=${people}&.order=-created.at&.limit=${last}&*`,
    ),
    read(line`.decision&.filed.assignee=${people}&.created.at>${week}&*`),
    read(
      line`.decision&.filed.assignee=${people}&.order=-created.at&.limit=${last}&*`,
    ),
  ])).flat()
  let rows = [...new Map(found.map((b) => [b.entity.eid, b])).values()]
  if (!rows.length) return []
  let texted = rows.filter((b) => part(b, 'delivered')?.channel == 'text')
  let since = texted.map((b) => String(part(b, 'created')?.at ?? '')).sort()[0]
  let [letters, texts] = await Promise.all([
    read(
      line`.mail.target=${
        rows.map((b) => b.entity.eid)
      }&.deliver&.fields=mail.target`,
    ),
    since && numbers.length
      ? read(line`.text.to=${numbers}&.created.at>=${since}&.fields=doc.body`)
      : [],
  ])
  let bodies = texts.map((b) => String(part(b, 'doc')?.body ?? ''))
  let carried = new Set(letters.map((b) => part(b, 'mail')?.target))
  for (let b of texted) {
    let words = opening(b)
    if (bodies.some((body) => body.startsWith(words))) carried.add(b.entity.eid)
  }
  return rows.filter((b) => !carried.has(b.entity.eid)).map(message)
}
